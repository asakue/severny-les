import * as three_module_exports from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { countryNames, hasFlag, applyFlagSprite } from "../data/countries.js";
import { driverBook } from "../data/driverBook.js";
import { onlineBoard } from "../data/onlineBoard.js";
import { preloadAudioAssets, loadWavePCM, loadWiperPCM, loadImpactPCM, loadEntryBuffer, getCachedAudio, loadPioneerFaceGLB } from "../audio/assets.js";
import { WEATHER_LIST, getSavedWeatherId, saveWeatherId, getWeather, weatherLabel } from "./weather.js";
import { VEHICLE_LIST, getSavedVehicleId, saveVehicleId, getVehicle, vehicleTag } from "./vehicles.js";
import { dailyRallyInfo, isDailyHash, readDailyBoard, recordDailyRun } from "./dailyRally.js";
import { createGhostRecorder, saveGhost, loadGhost, createGhostVisual } from "./ghost.js";
import { createCoDriver } from "./codriver.js";
import { createDRS } from "./drs.js";
import { createHaptics } from "./haptics.js";
import { createPhotoMode } from "./photoMode.js";
import { createKareliaWorld } from "./kareliaWorld.js";
import { buildKopeykaInterior } from "./kopeykaCabin.js";
import { createCabinStyleController, makeWheelBadgeTexture } from "./cabinStyles.js";

const initialDOM = Array.from(document.body.children)
  .filter((el) => el.localName !== "script" && el.id !== "pioneer-player" && el.id !== "photoPanel")
  .map((el) => el.cloneNode(true));

let persistentRenderer = null;
let persistentPortal = null;
let cachedAssetsStarted = false;

function hasHalfFloatRT(renderer) {
  const gl = renderer.getContext();
  if (!renderer.capabilities.isWebGL2) return false;
  return !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
}

function disposeObjectTree(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse?.((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        materials.add(m);
        for (const v of Object.values(m)) {
          if (v && v.isTexture) textures.add(v);
        }
        if (m.uniforms) {
          for (const u of Object.values(m.uniforms)) {
            if (u?.value?.isTexture) textures.add(u.value);
          }
        }
      }
    }
  });
  for (const g of geometries) g.dispose?.();
  for (const m of materials) m.dispose?.();
  for (const tx of textures) tx.dispose?.();
}

function mergeStaticCabinMeshes(THREE, root, excludeRoots) {
  const excluded = new Set();
  for (const r of excludeRoots) {
    if (!r) continue;
    r.traverse?.((o) => excluded.add(o));
  }
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const toRemove = [];
  root.traverse((o) => {
    if (!o.isMesh || excluded.has(o) || o.isSkinnedMesh || o.isInstancedMesh || o.isBatchedMesh) return;
    if (o.userData?.reflect || o.userData?.blurBlade !== undefined || o.userData?.noMerge) return;
    const m = o.material;
    if (!m || Array.isArray(m) || m.transparent || m.emissiveMap || m.map || m.normalMap || m.roughnessMap || m.alphaTest || m.userData?.noMerge) return;
    const g = o.geometry;
    if (!g || !g.attributes?.position || !g.attributes?.normal || g.attributes?.color || g.morphAttributes?.position?.length) return;
    if (g.drawRange?.start || Number.isFinite(g.drawRange?.count)) return;
    const key = [m.uuid, o.castShadow ? 1 : 0, o.receiveShadow ? 1 : 0, o.layers.mask, o.renderOrder].join("|");
    if (!buckets.has(key)) buckets.set(key, { material: m, cast: o.castShadow, receive: o.receiveShadow, mask: o.layers.mask, order: o.renderOrder, items: [] });
    buckets.get(key).items.push(o);
  });
  let mergedCount = 0;
  for (const b of buckets.values()) {
    if (b.items.length < 3) continue;
    const parts = [];
    for (const mesh of b.items) {
      let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      // Keep only position + normal + uv for clean merge
      for (const name of Object.keys(geo.attributes)) {
        if (name !== "position" && name !== "normal" && name !== "uv") geo.deleteAttribute(name);
      }
      if (!geo.attributes.uv) {
        geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      }
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
      geo.applyMatrix4(rel);
      parts.push(geo);
    }
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) continue;
    const holder = new THREE.Mesh(merged, b.material);
    holder.name = "Merged cabin batch";
    holder.castShadow = b.cast;
    holder.receiveShadow = b.receive;
    holder.layers.mask = b.mask;
    holder.renderOrder = b.order;
    holder.userData.mergedCabin = true;
    root.add(holder);
    for (const orig of b.items) toRemove.push(orig);
    mergedCount += b.items.length;
  }
  for (const orig of toRemove) orig.parent?.remove(orig);
  return mergedCount;
}

export function mountDrive(launch = null, options = {}) {
  if (options.portal) persistentPortal = options.portal;
  const portal = persistentPortal;
  if (!cachedAssetsStarted) {
    cachedAssetsStarted = true;
    preloadAudioAssets();
  }
  const routeTargets = [];
  const trackRT = (rt) => { routeTargets.push(rt); return rt; };
  let activeWeather = getWeather(getSavedWeatherId());
  let activeVehicle = getVehicle(getSavedVehicleId());
  let cabinStyleCtrl = null;
  const odoKey = "minus34.odometer.v1";
  const transKey = "minus34.transmission.v1";
  let transmissionMode = "auto";
  try {
    if (localStorage.getItem(transKey) === "manual") transmissionMode = "manual";
  } catch {}
  let lifetimeMeters = 2298000, odoDirty = false, odoLastSaved = 2298000, gearRequest = 0;
  try {
    const storedOdo = Number(localStorage.getItem(odoKey));
    if (Number.isFinite(storedOdo) && storedOdo >= 2298000) lifetimeMeters = odoLastSaved = storedOdo;
  } catch {}
  let photoMode = null;
  const dailyMeta = isDailyHash(launch?.fragment ?? location.hash);

    const phoneLayout = document.documentElement.classList.contains("handheld");
    const graphicsVariant = new URLSearchParams(location.search).get("detail");
    const lightPhone = phoneLayout && graphicsVariant !== "full";
    const balancedRoad = graphicsVariant !== "full";
    const originalDetail = Object.freeze({ road: false, fog: false, mirror: false, crop: false, trees: false, compactShadows: false, mobileDrive: false });
    let savedTreeLOD = null;
    try { const v = localStorage.getItem("minus34.treeLOD.v1"); if (v === "0" || v === "1") savedTreeLOD = v === "1"; } catch {}
    let detail = {
      road: balancedRoad,
      fog: balancedRoad,
      mirror: lightPhone,
      crop: phoneLayout,
      trees: savedTreeLOD ?? (graphicsVariant !== "full"),
      compactShadows: lightPhone,
      mobileDrive: lightPhone,
      rearGrid: lightPhone,
      weakShadow: lightPhone,
      volFogHalf: graphicsVariant !== "full",
      glassScale: graphicsVariant === "full" ? 1 : lightPhone ? 0.5 : 2 / 3
    };
    const WORLD_SHADOWS = `
uniform highp sampler2DShadow winterDepth;
uniform mat4 beamClip;
uniform float beamSpan;
uniform mat4 lampClips[6];
uniform vec4 lampTiles[6];
uniform vec2 shadowStep;
uniform float shadowOn;
float winterPCF(vec4 pos,vec4 rect,float strength) {
  if(pos.w<=0.0) return 1.;
  vec3 ndc=pos.xyz/pos.w;
  float edge=max(abs(ndc.x),abs(ndc.y));
  if(edge>=.999 || abs(ndc.z)>=1.) return 1.;
  vec2 texel=shadowStep;
  vec2 uv=rect.xy+(ndc.xy*.5+.5)*rect.zw;
  uv=clamp(uv,rect.xy+2.*texel,rect.xy+rect.zw-2.*texel);
  float z=ndc.z*.5+.5-.000009-.00068/pos.w;
  // Four rotated bilinear comparison taps. Do not mix across atlas boundaries.
  float vis=texture(winterDepth,vec3(uv+vec2(-.76,-.28)*texel,z));
  vis+=texture(winterDepth,vec3(uv+vec2(.28,-.76)*texel,z));
  vis+=texture(winterDepth,vec3(uv+vec2(.76,.28)*texel,z));
  vis+=texture(winterDepth,vec3(uv+vec2(-.28,.76)*texel,z));
  return 1.-strength*(1.-vis*.25)*(1.-smoothstep(.83,1.,edge));
}
float headShadow(vec3 p,vec3 n) {
  if(shadowOn<.5) return 1.;
  vec4 q=beamClip*vec4(p,1.);
  if(q.w<.4 || q.w>=60.)return 1.;
  q+=beamClip*vec4(n*(.006+.0025*q.w),0.);
  return winterPCF(q,vec4(0.,0.,beamSpan,beamSpan),.89*(1.-smoothstep(42.,60.,q.w)));
}
float lampShadow(int i,vec3 p,vec3 n) {
  if(shadowOn<.5)return 1.;
  vec4 q=lampClips[i]*vec4(p+(.055*n),1.);
  return winterPCF(q,lampTiles[i],.86);
}`;
    function addShadowUniforms(THREE, u2) {
      u2.winterDepth = { value: null };
      u2.beamClip = { value: new THREE.Matrix4() };
      u2.beamSpan = { value: 0.5 };
      u2.lampClips = { value: Array.from({ length: 6 }, () => new THREE.Matrix4()) };
      u2.lampTiles = { value: Array.from({ length: 6 }, () => new THREE.Vector4()) };
      u2.shadowStep = { value: new THREE.Vector2() };
      u2.shadowOn = { value: 0 };
      return u2;
    }
    function setupWorldShadows(THREE, renderer2, world2, lightUniforms2) {
      const T2 = THREE, U = lightUniforms2, N = 640, W = N * 4, H = N * 2;
      const depth = new T2.DepthTexture(W, H, T2.UnsignedIntType);
      depth.minFilter = depth.magFilter = T2.LinearFilter;
      depth.compareFunction = T2.LessEqualCompare;
      const atlas = trackRT(new T2.WebGLRenderTarget(W, H, {
        depthTexture: depth,
        depthBuffer: true,
        stencilBuffer: false,
        type: T2.UnsignedByteType,
        format: T2.RedFormat,
        minFilter: T2.NearestFilter,
        magFilter: T2.NearestFilter
      }));
      atlas.texture.name = "Shadow atlas auxiliary channel";
      atlas.scissorTest = true;
      U.winterDepth.value = depth;
      U.shadowStep.value.set(1 / W, 1 / H);
      const scene = new T2.Scene(), cache = /* @__PURE__ */ new Map(), terrain = [], chunks = [], moving = [];
      function depthMaterial(tex) {
        if (cache.has(tex)) return cache.get(tex);
        const m = new T2.ShaderMaterial({
          uniforms: tex ? { leafMap: { value: tex } } : {},
          colorWrite: false,
          depthWrite: true,
          side: T2.DoubleSide,
          vertexShader: `
        ${tex ? "varying vec2 vUV;" : ""}
        void main(){
          ${tex ? "vUV=uv;" : ""}
          vec4 p=vec4(position,1.);
          #ifdef USE_INSTANCING
            p=instanceMatrix*p;
          #endif
          gl_Position=projectionMatrix*modelViewMatrix*p;
        }`,
          fragmentShader: `
        ${tex ? "varying vec2 vUV; uniform sampler2D leafMap;" : ""}
        void main(){
          ${tex ? "if(texture2D(leafMap,vUV).a<.39) discard;" : ""}
          gl_FragColor=vec4(1.);
        }`
        });
        cache.set(tex, m);
        return m;
      }
      const fixturesByRoot = new Map(poleFixtures.map((f) => [f.root, f]));
      world2.updateMatrixWorld(true);
      world2.traverse((o) => {
        if (!o.isMesh || !o.geometry || Array.isArray(o.material)) return;
        const forest = o.material.uniforms?.forestAlbedo?.value;
        const road = !!o.geometry.attributes.roadData;
        const fixture = fixturesByRoot.get(o.parent);
        const post = o.userData.delineators || o.geometry.type === "CylinderGeometry" && (fixture || o.geometry.parameters?.height > 3);
        if (!forest && !road && !post) return;
        const material = depthMaterial(forest && o.material.side === T2.DoubleSide ? forest : null);
        let g = o.geometry, copy;
        if (road) {
          const positions = g.attributes.position;
          let colsN = 1;
          while (colsN < positions.count && Math.abs(positions.getZ(colsN) - positions.getZ(0)) < 0.01) colsN++;
          const rowsN = Math.floor(positions.count / colsN);
          if (rowsN < 4) return;
          const idx = [];
          for (let j = 0; j < rowsN - 3; j += 3) {
            for (let i = 0; i < colsN - 1; ) {
              let k = Math.min(i + (Math.abs(i - (colsN - 1) * 0.5) < 28 ? 5 : 1), colsN - 1);
              const a = j * colsN + i, b = a + 3 * colsN, c = j * colsN + k;
              idx.push(a, c, b, b, c, c + 3 * colsN);
              i = k;
            }
          }
          g = new T2.BufferGeometry();
          g.setAttribute("position", o.geometry.attributes.position);
          g.setIndex(idx);
          const stride = idx.length / Math.floor((rowsN - 1) / 3);
          terrain.push({ g, stride, start: -g.attributes.position.getZ(0), scale: 1 / (g.attributes.position.getZ(0) - g.attributes.position.getZ(colsN * 3)) });
        }
        if (o.isInstancedMesh) {
          copy = new T2.InstancedMesh(g, material, 0);
          copy.instanceMatrix = o.instanceMatrix;
          copy.count = o.count;
          if (forest) {
            const start = Number(o.parent.name.split(" ").pop());
            if (Number.isFinite(start)) chunks.push([copy, start, o]);
          }
        } else copy = new T2.Mesh(g, material);
        if (post) moving.push([copy, o, fixture]);
        if (endless && forest) copy.boundingSphere = o.boundingSphere;
        copy.matrixAutoUpdate = false;
        copy.matrix.copy(o.matrixWorld);
        copy.frustumCulled = !road;
        scene.add(copy);
      });
      const lampCam = new T2.PerspectiveCamera(136, 1, 0.29, 23);
      lampCam.up.set(0, 0, -1);
      const beamCam = new T2.PerspectiveCamera(55, 2, 0.34, 65);
      const target = new T2.Vector3(), beamMatrix = U.beamClip.value;
      const slots = Array.from({ length: 6 }, (_, i) => {
        const x = (i + 2) % 4, y = i < 2 ? 0 : 1;
        return { key: null, x: x * N, y: y * N, matrix: new T2.Matrix4(), rect: new T2.Vector4(x / 4, y / 2, 0.25, 0.5) };
      });
      const terrainCorner = new T2.Vector3();
      function renderTile(cam2, out, x, y, w2, h2, nearS, farS) {
        for (const [mesh, initial, o] of chunks) {
          const start = endless ? o.parent.userData.forestStart : initial;
          if (endless) {
            mesh.count = o.count;
            mesh.boundingSphere = o.boundingSphere;
          }
          const alt = o.geometry.userData;
          if (alt.beamDepth) {
            const use = cam2 === beamCam && detail.mobileDrive;
            mesh.geometry = use ? alt.beamDepth : o.geometry;
          }
          mesh.visible = mesh.count > 0 && start <= farS && start + 36 >= nearS;
        }
        cam2.updateMatrixWorld(true);
        if (cam2 === beamCam && detail.mobileDrive) {
          let lo = Infinity, hi = -Infinity;
          for (let j = 0; j < 8; j++) {
            const s = -terrainCorner.set(j & 1 ? 1 : -1, j & 2 ? 1 : -1, j & 4 ? 1 : -1).unproject(cam2).z;
            lo = Math.min(lo, s);
            hi = Math.max(hi, s);
          }
          nearS = Math.max(nearS, lo - 1);
          farS = Math.min(farS, hi + 1);
        }
        for (const t of terrain) {
          if (endless) {
            t.start = -t.g.attributes.position.getZ(0);
            t.scale = 7 / 3;
          }
          const from = Math.max(0, Math.floor((nearS - t.start) * t.scale) - 1);
          const last = Math.ceil((farS - t.start) * t.scale) + 1;
          t.g.setDrawRange(from * t.stride, Math.max(0, last - from) * t.stride);
        }
        out.multiplyMatrices(cam2.projectionMatrix, cam2.matrixWorldInverse);
        atlas.viewport.set(x, y, w2, h2);
        atlas.scissor.set(x, y, w2, h2);
        renderer2.setRenderTarget(atlas);
        renderer2.clear(false, true, false);
        renderer2.render(scene, cam2);
      }
      const lampKeys = Array(6);
      return function updateShadows2(state) {
        const oldTarget = renderer2.getRenderTarget(), auto = renderer2.autoClear;
        const oldXr = renderer2.xr.enabled;
        renderer2.xr.enabled = false;
        renderer2.autoClear = false;
        const lamps = U.lamps.value;
        try {
          if (state.prime) {
            renderer2.setRenderTarget(atlas);
            renderer2.compile(scene, beamCam);
          }
          for (const [copy, source, fixture] of moving) {
            copy.visible = source.visible && source.parent.visible && fixture?.active !== false;
            if (!copy.visible) continue;
            source.updateWorldMatrix(true, false);
            copy.matrix.copy(source.matrixWorld);
            copy.matrixWorldNeedsUpdate = true;
            if (source.isInstancedMesh) {
              copy.count = source.count;
              copy.frustumCulled = false;
            }
          }
          for (let i = 0; i < 6; i++) lampKeys[i] = lamps[i].z;
          for (const slot of slots) {
            if (slot.key !== null && poleImpacts.shadowDirty(-slot.key)) slot.key = null;
          }
          roadside.refreshShadows(slots);
          for (let i = 0; i < 6; i++) {
            const L = lamps[i], key = lampKeys[i];
            if (L.w < 0) {
              U.lampClips.value[i].identity();
              U.lampTiles.value[i].set(0, 0, 0, 0);
              continue;
            }
            if (endless && Math.abs(state.s + L.z) > 161) {
              U.lampClips.value[i].identity();
              U.lampTiles.value[i].set(0, 0, 0, 0);
              continue;
            }
            let slot = slots.find((t) => t.key === key);
            if (!slot) {
              slot = slots.find((t) => t.key === null || !lampKeys.includes(t.key));
              lampCam.position.set(L.x, L.y, L.z);
              lampCam.lookAt(L.x, L.y - 1, L.z);
              renderTile(lampCam, slot.matrix, slot.x, slot.y, N, N, -L.z - 24, -L.z + 24);
              slot.key = key;
            }
            U.lampClips.value[i].copy(slot.matrix);
            U.lampTiles.value[i].copy(slot.rect);
          }
          beamCam.position.copy(U.car.value);
          target.copy(beamCam.position).add(U.aim.value);
          target.y += 0.045;
          beamCam.lookAt(target);
          const size = detail.compactShadows ? 480 : N;
          U.beamSpan.value = size / H;
          renderTile(beamCam, beamMatrix, 0, 0, size * 2, size, state.s - 73, state.s + 73);
          U.shadowOn.value = 1;
        } finally {
          renderer2.setRenderTarget(oldTarget);
          renderer2.autoClear = auto;
          renderer2.xr.enabled = oldXr;
        }
      };
    }
    const { tr, langCode, unitText, localNumber } = northLocale;
    function bindDrivingText() {
      const bindings = [];
      function bind(target, field) {
        const original = target[field], key = original.trim(), plain = key.replace(/ · (?:Esc|V|F|M)$/, "");
        if (!northLocale.has(plain)) return;
        const at = original.indexOf(plain);
        bindings.push(() => target[field] = original.slice(0, at) + tr(plain) + original.slice(at + plain.length));
      }
      for (const root of document.querySelectorAll("#intro,#pause,#hud,#finish,#crash,#moviePanel,#actions,#audioPanel,#seatPanel,#stage,#touch,#screenHelp")) {
        const nodes = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        let el = root;
        while (el) {
          if (el.nodeType === 3) bind(el, "data");
          else for (const attr of ["title", "aria-label"]) {
            const value = el.getAttributeNode(attr);
            if (value) bind(value, "value");
          }
          el = nodes.nextNode();
        }
      }
      return () => {
        for (const paint of bindings) paint();
      };
    }
    function setTwoLines(el, key) {
      const [first, second] = tr(key).split("|");
      el.replaceChildren(first, document.createElement("br"), " " + second);
    }
    function languageMenu(signal, onChange) {
      const { languages, selection, select, detect } = northLocale;
      const opener = document.createElement("button");
      opener.id = "languageButton";
      opener.type = "button";
      opener.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.3"/><ellipse cx="12" cy="12" rx="4.3" ry="9.3"/><path d="M3 12h18"/></svg><span></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg>';
      opener.setAttribute("aria-haspopup", "listbox");
      opener.setAttribute("aria-controls", "languageMenu");
      opener.setAttribute("aria-expanded", "false");
      const backdrop = document.createElement("div"), menu = document.createElement("div");
      backdrop.id = "languageBackdrop";
      backdrop.hidden = true;
      menu.id = "languageMenu";
      menu.setAttribute("role", "listbox");
      backdrop.append(menu);
      document.body.append(backdrop);
      const choices = [];
      let here = "ready", current = 0;
      function choose(code) {
        close();
        select(code);
        render();
        onChange();
        opener.focus({ preventScroll: true });
      }
      for (const code of ["", ...Object.keys(languages)]) {
        const b = document.createElement("button");
        b.type = "button";
        b.tabIndex = -1;
        b.dataset.code = code;
        b.setAttribute("role", "option");
        const name = document.createElement("span"), short = document.createElement("small");
        if (code) {
          const meta = languages[code];
          name.textContent = meta[0];
          name.lang = meta[2];
          name.dir = code === "ar" ? "rtl" : "ltr";
          short.textContent = code.toUpperCase();
        }
        short.setAttribute("aria-hidden", "true");
        b.append(name, short);
        menu.append(b);
        choices.push(b);
        b.onclick = () => choose(code);
      }
      function render() {
        const active = languages[langCode()];
        opener.querySelector("span").textContent = active[1];
        opener.setAttribute("aria-label", tr("\u042F\u0437\u044B\u043A") + " \xB7 " + active[0]);
        opener.title = tr("\u042F\u0437\u044B\u043A") + " \xB7 " + active[0];
        menu.setAttribute("aria-label", tr("\u042F\u0437\u044B\u043A"));
        choices[0].firstChild.textContent = tr("\u041A\u0430\u043A \u0432 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435");
        choices[0].lastChild.textContent = detect().toUpperCase();
        for (const b of choices) b.setAttribute("aria-selected", String(b.dataset.code === selection()));
      }
      function focus(index) {
        current = (index + choices.length) % choices.length;
        const el = choices[current];
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: "nearest" });
      }
      function place() {
        if (backdrop.hidden) return;
        const box = opener.getBoundingClientRect();
        if (here === "ready" && !document.body.classList.contains("driverPage")) {
          menu.style.maxHeight = Math.max(50, innerHeight - 32) + "px";
          menu.style.left = (innerWidth - menu.offsetWidth) / 2 + "px";
          menu.style.top = (innerHeight - menu.offsetHeight) / 2 + "px";
          return;
        }
        const left = here === "ready" ? box.left : box.right - menu.offsetWidth;
        menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, left)) + "px";
        const top = Math.max(8, Math.min(innerHeight - 128, box.bottom + 8));
        menu.style.top = top + "px";
        menu.style.maxHeight = Math.max(86, innerHeight - top - 12) + "px";
      }
      function open() {
        backdrop.hidden = false;
        opener.setAttribute("aria-expanded", "true");
        place();
        focus(choices.findIndex((b) => b.dataset.code === selection()));
      }
      function close() {
        backdrop.hidden = true;
        opener.setAttribute("aria-expanded", "false");
      }
      function move(mode) {
        here = mode;
        close();
        opener.hidden = mode !== "ready" && mode !== "pause";
        if (mode === "ready") document.getElementById("intro").prepend(opener);
        if (mode === "pause") document.getElementById("leavePanel").before(opener);
      }
      opener.onclick = open;
      backdrop.onclick = (e) => {
        if (e.target === backdrop) {
          close();
          opener.focus({ preventScroll: true });
        }
      };
      window.addEventListener("resize", place, { signal });
      window.addEventListener("keydown", (e) => {
        if (backdrop.hidden) {
          if (e.target === opener && ["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            open();
          }
          return;
        }
        e.stopImmediatePropagation();
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        const key = e.key;
        if (key === "Escape" || key === "Tab") {
          close();
          opener.focus({ preventScroll: true });
          return;
        }
        if (key === "ArrowDown" || key === "ArrowUp") focus(current + (key === "ArrowDown" ? 1 : -1));
        else if (key === "Home" || key === "End") focus(key === "Home" ? 0 : choices.length - 1);
        else if ((key === "Enter" || key === " ") && !e.repeat) choices[current].click();
        else if (key.length === 1) {
          const i = choices.findIndex((b) => b.firstChild.textContent.toLowerCase().startsWith(key.toLowerCase()));
          if (i >= 0) focus(i);
        }
      }, { capture: true, signal });
      render();
      move("ready");
      return { move };
    }
    function countryPicker({ get, onSelect, onBack }) {
      const page = get("countryPage"), field = get("countrySearch"), list = get("countryList");
      let selected = "", lastLang = "", names, rows = [];
      const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, "").replace(/[\p{P}\s]+/gu, " ").trim();
      function countryName(code) {
        if (lastLang !== langCode()) {
          lastLang = langCode();
          names = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(document.documentElement.lang, { type: "region" }) : null;
        }
        return names?.of(code) || countryNames[code] || code;
      }
      function flag(code, spoken = true) {
        const el = document.createElement("span");
        el.className = "driverCountry";
        el.dataset.code = code;
        el.dir = "ltr";
        if (spoken) {
          el.title = countryName(code);
          el.setAttribute("role", "img");
          el.setAttribute("aria-label", el.title);
        } else el.setAttribute("aria-hidden", "true");
        const pic = document.createElement("span");
        pic.className = "flagSprite";
        if (!applyFlagSprite(pic, code, 24, 18)) el.textContent = code;
        else el.append(pic);
        return el;
      }
      function badge(el, code) {
        el.querySelector(".driverCountry")?.remove();
        if (hasFlag(code)) el.prepend(flag(code));
      }
      function refresh() {
        const query = fold(field.value);
        const exact = [], prefix = [], matches = [];
        for (const row of rows) {
          if (!query || row.matches.includes(query)) exact.push(row.button);
          else if (row.matches.some((s) => s.startsWith(query))) prefix.push(row.button);
          else if (row.matches.some((s) => s.includes(query))) matches.push(row.button);
        }
        list.replaceChildren(...exact, ...prefix, ...matches);
        list.toggleAttribute("data-query", !!query);
        list.scrollTop = 0;
        get("noCountry").hidden = list.childElementCount > 0;
      }
      function paint() {
        const order = new Intl.Collator(document.documentElement.lang, { sensitivity: "base" });
        rows = Object.entries(countryNames).map(([code, english]) => {
          const title = countryName(code);
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.code = code;
          button.setAttribute("aria-pressed", String(selected === code));
          const text = document.createElement("span"), tag = document.createElement("small");
          text.textContent = title;
          tag.textContent = code;
          tag.dir = "ltr";
          tag.setAttribute("aria-hidden", "true");
          button.append(flag(code, false), text, tag);
          const aliases = { US: "usa united states america \u0441\u0448\u0430", GB: "uk britain great britain \u0432\u0435\u043B\u0438\u043A\u043E\u0431\u0440\u0438\u0442\u0430\u043D\u0438\u044F \u0430\u043D\u0433\u043B\u0438\u044F", RU: "\u0440\u0444 \u0440\u043E\u0441\u0441\u0438\u044F russian federation", AE: "uae \u043E\u0430\u044D", KR: "south korea \u044E\u0436\u043D\u0430\u044F \u043A\u043E\u0440\u0435\u044F", DE: "deutschland germany", CN: "china prc \u043A\u043D\u0440" };
          return { title, button, matches: [code, title, english, ...aliases[code] ? [aliases[code]] : []].map(fold) };
        }).sort((a, b) => Number(b.button.dataset.code === selected) - Number(a.button.dataset.code === selected) || order.compare(a.title, b.title));
        refresh();
      }
      function labels() {
        get("countryTitle").textContent = tr("\u041E\u0442\u043A\u0443\u0434\u0430 \u0442\u044B?");
        get("countryHint").textContent = tr("\u0412\u044B\u0431\u0435\u0440\u0438 \u0441\u0442\u0440\u0430\u043D\u0443. \u0415\u0451 \u0444\u043B\u0430\u0433 \u043F\u043E\u044F\u0432\u0438\u0442\u0441\u044F \u0440\u044F\u0434\u043E\u043C \u0441 \u0438\u043C\u0435\u043D\u0435\u043C \u0432 \u0442\u0430\u0431\u043B\u0438\u0446\u0435 \u0440\u0435\u043A\u043E\u0440\u0434\u043E\u0432.");
        field.placeholder = tr("\u041F\u043E\u0438\u0441\u043A \u0441\u0442\u0440\u0430\u043D\u044B");
        field.setAttribute("aria-label", field.placeholder);
        get("countryBack").textContent = tr("\u041D\u0430\u0437\u0430\u0434");
        get("countrySkip").textContent = tr(selected ? "\u0411\u0435\u0437 \u0444\u043B\u0430\u0433\u0430" : "\u041F\u0440\u043E\u043F\u0443\u0441\u0442\u0438\u0442\u044C");
        get("noCountry").textContent = tr("\u041D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E");
        list.setAttribute("aria-label", tr("\u0412\u044B\u0431\u0435\u0440\u0438 \u0441\u0442\u0440\u0430\u043D\u0443"));
        if (!page.hidden) paint();
      }
      function show(code) {
        selected = code;
        page.hidden = false;
        field.value = "";
        labels();
        if (!phoneLayout) field.focus({ preventScroll: true });
      }
      function hide() {
        page.hidden = true;
        rows = [];
        list.replaceChildren();
        field.value = "";
      }
      list.onclick = (e) => {
        const button = e.target.closest("button[data-code]");
        if (button && !button.hidden) onSelect(button.dataset.code);
      };
      field.oninput = refresh;
      page.onkeydown = (e) => {
        if (e.isComposing) return;
        const inField = e.target === field;
        if (!inField && !list.contains(e.target)) return;
        const buttons = [...list.querySelectorAll("button:not([hidden])")];
        if (e.key === "Enter" && inField) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat && buttons.length) {
            if (buttons.length === 1 || field.value.trim()) buttons[0].click();
            else buttons[0].focus();
          }
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const i = inField ? e.key === "ArrowDown" ? 0 : buttons.length - 1 : buttons.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1);
        (buttons[i] || field).focus();
      };
      get("countrySkip").onclick = () => onSelect("");
      get("countryBack").onclick = onBack;
      return { show, hide, labels, badge, get open() {
        return !page.hidden;
      } };
    }
    function buildDriverMenu({ get, baseKey, formatDistance, display, openPage, closePage }) {
      const root = get("intro");
      root.insertAdjacentHTML("beforeend", `
 <div id="driverDock">
  <button type="button" id="driverEdit" aria-controls="driverWelcome">
   <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20c0-7.5 15-7.5 15 0"/></svg><bdi></bdi>
  </button>
  <button type="button" id="showRecords" aria-controls="records">
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4h11v4.5c0 3.8-2.6 6.5-5.5 6.5s-5.5-2.7-5.5-6.5zM6 6H2.5q0 6 5 6M18 6h3.5q0 6-5 6M12 15v5m-4 0h8"/></svg><span></span>
  </button>
 </div>
 <div id="driverLayer" hidden>
  <form id="driverWelcome" hidden autocomplete="off" aria-labelledby="nameTitle" aria-describedby="nameHint">
   <h2 id="nameTitle"></h2>
   <p id="nameHint"></p>
   <div class="driverField">
    <input id="driverName" dir="auto" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" enterkeyhint="done">
    <button id="driverConfirm" type="submit"><span></span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 12h17m-7-7 7 7-7 7"/></svg></button>
   </div>
   <div id="shareBox">
    <label><input id="shareRecords" type="checkbox" aria-describedby="shareHint"><span id="shareLabel"></span></label>
    <div id="shareHint"></div>
   </div>
   <div class="driverLinks"><button id="driverCancel" type="button" hidden></button><button type="button" id="driverSkip"></button></div>
  </form>
  <section id="countryPage" hidden aria-labelledby="countryTitle" aria-describedby="countryHint">
   <h2 id="countryTitle"></h2>
   <p id="countryHint"></p>
   <div class="countryBox">
    <label for="countrySearch">
     <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
     <input id="countrySearch" autocomplete="off" type="search" dir="auto" spellcheck="false" maxlength="64" enterkeyhint="search">
    </label>
    <div id="countryList" role="group"></div>
    <p id="noCountry" hidden role="status"></p>
   </div>
   <div class="driverLinks"><button id="countryBack" type="button"></button><button type="button" id="countrySkip"></button></div>
  </section>
  <section id="records" hidden aria-labelledby="recordsTitle">
   <h2 id="recordsTitle"></h2>
   <div id="rankScope" role="group">
     <button id="rankWorld" type="button"></button>
     <button id="rankLocal" type="button"></button>
     <button id="rankTop" type="button" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 4h14M5.5 14 12 7.5 18.5 14M12 8v12"/></svg></button>
     <button id="rankRefresh" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 9a8.3 8.3 0 1 0 0 6M20 3v6h-6"/></svg></button>
   </div>
   <div id="recordModes" role="group">
     <button id="rankRally" type="button"><span></span></button>
     <button id="rankSprint" type="button"><span></span></button>
   </div>
   <div id="rankWindow">
   <div id="rankingScroll" tabindex="0">
    <table><thead><tr><th scope="col">#</th><th scope="col" id="recordPerson"></th><th scope="col" id="recordMeasure"></th></tr></thead><tbody id="recordRows"></tbody></table>
    <p id="emptyRecord" role="status"></p><button id="rankMore" type="button" hidden></button>
   </div>
   <button id="rankPin" type="button" aria-controls="rankingScroll" hidden>
    <span class="rankPosition"><span id="rankLabel"></span><span id="rankFraction"></span></span>
    <span id="rankName"><bdi></bdi></span>
    <bdi id="rankValue"></bdi>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
   </button>
   </div>
   <button id="recordsBack" type="button"></button>
  </section>
  <div id="driverNote"></div>
 </div>`);
      const field = get("driverName"), confirm = get("driverConfirm"), form = get("driverWelcome"), layer = get("driverLayer"), dock = get("driverDock"), board = get("records"), edit = get("driverEdit"), rank = get("showRecords");
      let distance = true, first = false;
      const picker = countryPicker({ get, onSelect: (code) => set(field.value, code), onBack: backToName });
      function backToName() {
        picker.hide();
        form.hidden = false;
        field.focus({ preventScroll: true });
      }
      for (const mode of ["Rally", "Sprint"]) {
        const button = get("rank" + mode);
        button.prepend(get("choose" + mode).querySelector("svg").cloneNode(true));
        button.onclick = () => {
          distance = mode === "Rally";
          paintBoard();
        };
      }
      const share = get("shareRecords"), scope = get("rankScope"), more = get("rankMore"), note = get("driverNote");
      let world2 = onlineBoard.enabled, sequence = 0;
      scope.hidden = get("shareBox").hidden = !onlineBoard.enabled;
      get("rankWorld").onclick = () => {
        world2 = true;
        paintBoard();
      };
      get("rankLocal").onclick = () => {
        world2 = false;
        paintBoard();
      };
      get("rankRefresh").onclick = () => paintBoard();
      more.onclick = () => paintBoard(true);
      function hint() {
        note.textContent = tr(!driverBook.persistent ? "\u0420\u0435\u043A\u043E\u0440\u0434\u044B \u0445\u0440\u0430\u043D\u044F\u0442\u0441\u044F \u0434\u043E \u0437\u0430\u043A\u0440\u044B\u0442\u0438\u044F \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B." : onlineBoard.enabled && board.hidden ? "\u0413\u043E\u0441\u0442\u0435\u0432\u044B\u0435 \u0441\u0442\u0430\u0440\u0442\u044B \u0441\u0447\u0438\u0442\u0430\u0435\u043C \u0430\u043D\u043E\u043D\u0438\u043C\u043D\u043E. \u0420\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B \u043E\u0441\u0442\u0430\u044E\u0442\u0441\u044F \u043D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435." : !board.hidden && world2 ? "\u041E\u0431\u0449\u0438\u0439 \u0440\u0435\u0439\u0442\u0438\u043D\u0433" : "\u0420\u0435\u043A\u043E\u0440\u0434\u044B \u0445\u0440\u0430\u043D\u044F\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u0432 \u044D\u0442\u043E\u043C \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435.");
      }
      const pin = get("rankPin"), top = get("rankTop"), body = get("recordRows"), scroll = get("rankingScroll");
      const viewport = get("rankWindow"), header = scroll.querySelector("th");
      let own = null, ownRow = null, nextOffset = 0, fromMiddle = false;
      function valueText(score) {
        return distance ? formatDistance(score) : display(world2 ? score / 1e3 : score);
      }
      function syncPin() {
        if (board.hidden || pin.hidden) return;
        const box = scroll.getBoundingClientRect(), row = ownRow?.getBoundingClientRect();
        const visible = !!row && row.top >= Math.max(box.top, header.getBoundingClientRect().bottom) - 1 && row.bottom <= box.bottom + 1;
        if (visible && document.activeElement === pin) scroll.focus({ preventScroll: true });
        pin.inert = visible;
        pin.setAttribute("aria-hidden", String(visible));
        viewport.classList.toggle("showPin", !visible);
        top.hidden = !fromMiddle && scroll.scrollTop < scroll.clientHeight;
      }
      function setSelf(entry, total) {
        own = entry;
        pin.hidden = !entry;
        viewport.classList.toggle("hasPin", !!entry);
        if (!entry) {
          viewport.classList.remove("showPin");
          top.hidden = !fromMiddle;
          return;
        }
        const fmt = new Intl.NumberFormat(document.documentElement.lang, { numberingSystem: "latn" });
        const fraction = get("rankFraction");
        fraction.replaceChildren();
        const parts = tr("{0} \u0438\u0437 {1}", "@", "#").split(/([@#])/);
        for (const part of parts) {
          if (part === "@" || part === "#") {
            const number = document.createElement("bdi");
            number.className = part === "@" ? "place" : "total";
            number.textContent = fmt.format(part === "@" ? entry.rank : total);
            fraction.append(number);
          } else fraction.append(part);
        }
        const nick = get("rankName"), value = get("rankValue");
        nick.querySelector("bdi").textContent = entry.who;
        picker.badge(nick, entry.country);
        value.dir = distance ? "auto" : "ltr";
        value.textContent = valueText(entry.score);
        pin.setAttribute("aria-label", [tr("\u0412\u0430\u0448\u0435 \u043C\u0435\u0441\u0442\u043E"), fraction.textContent, entry.who, value.textContent, pin.title].join(" \xB7 "));
        syncPin();
      }
      function revealSelf(animate) {
        if (!ownRow) return;
        const row = ownRow.getBoundingClientRect(), box = scroll.getBoundingClientRect();
        const inset = header.offsetHeight;
        const height = viewport.clientHeight;
        scroll.focus({ preventScroll: true });
        scroll.scrollTo({
          top: scroll.scrollTop + row.top - box.top + (row.height - inset - height) / 2,
          behavior: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant"
        });
        syncPin();
      }
      scroll.addEventListener("scroll", syncPin, { passive: true });
      const sizeWatch = new ResizeObserver(syncPin);
      sizeWatch.observe(scroll);
      sizeWatch.observe(body);
      pin.onclick = () => {
        if (ownRow) revealSelf(true);
        else if (world2 && own) paintBoard(false, true);
      };
      top.onclick = () => {
        if (fromMiddle) paintBoard();
        else scroll.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
        scroll.focus({ preventScroll: true });
      };
      async function paintBoard(append = false, near = false) {
        const requestId = ++sequence, empty = get("emptyRecord"), mode = distance ? "rally" : "sprint";
        get("rankRally").setAttribute("aria-pressed", String(distance));
        get("rankSprint").setAttribute("aria-pressed", String(!distance));
        get("rankWorld").setAttribute("aria-pressed", String(world2));
        get("rankLocal").setAttribute("aria-pressed", String(!world2));
        get("rankRefresh").hidden = !world2;
        get("recordMeasure").textContent = tr(distance ? "\u0414\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u044F" : "\u0412\u0440\u0435\u043C\u044F");
        hint();
        note.classList.remove("warning");
        if (!append && !near) {
          body.replaceChildren();
          scroll.scrollTop = 0;
          more.hidden = true;
          ownRow = null;
          nextOffset = 0;
          fromMiddle = false;
          setSelf(null);
        }
        const offset = append ? nextOffset : 0;
        let rows, total, entry = null, base = offset;
        if (world2) {
          if (!append && !near) {
            empty.textContent = tr("\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u043C \u0440\u0435\u043A\u043E\u0440\u0434\u044B\u2026");
            empty.hidden = false;
          }
          more.disabled = pin.disabled = true;
          try {
            const data = await onlineBoard.list(mode, offset, near);
            if (requestId !== sequence || board.hidden) return;
            rows = data.rows;
            total = data.total;
            base = data.offset ?? offset;
            if (onlineBoard.id && data.self?.playerId === onlineBoard.id) entry = data.self;
            if (onlineBoard.failed(mode)) {
              note.classList.add("warning");
              note.textContent = tr("\u0420\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u0442\u043E\u043B\u044C\u043A\u043E \u043D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435.");
            }
          } catch {
            if (requestId !== sequence || board.hidden) return;
            const error2 = tr("\u041D\u0435\u0442 \u0441\u0432\u044F\u0437\u0438 \u0441 \u0440\u0435\u0439\u0442\u0438\u043D\u0433\u043E\u043C. \u041B\u0438\u0447\u043D\u044B\u0435 \u0440\u0435\u043A\u043E\u0440\u0434\u044B \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B \u043D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435.");
            if (body.rows.length) {
              note.classList.add("warning");
              note.textContent = error2;
            } else {
              empty.textContent = error2;
              empty.hidden = false;
            }
            return;
          } finally {
            if (requestId === sequence) more.disabled = pin.disabled = false;
          }
        } else {
          rows = driverBook.results(baseKey(distance), distance);
          total = rows.length;
          pin.disabled = false;
        }
        if (near) {
          body.replaceChildren();
          ownRow = null;
          scroll.scrollTop = 0;
        }
        if (!append) fromMiddle = base > 0;
        nextOffset = base + rows.length;
        let last = null, position = 0;
        const self2 = world2 ? onlineBoard.id : null, before = body.rows.length;
        const known = new Set(Array.from(body.rows, (r) => r.dataset.profile));
        rows.forEach(({ who, score, country, playerId, rank: rank2 }, i) => {
          if (world2 && known.has(playerId)) return;
          const row = body.insertRow(), metric = valueText(score);
          if (world2) row.dataset.profile = playerId;
          if (last !== metric) position = i + 1;
          last = metric;
          const flag = world2 ? country : driverBook.country(who);
          if (world2 ? self2 && self2 === playerId : who === driverBook.name) {
            row.setAttribute("aria-current", "true");
            ownRow = row;
            entry = { rank: world2 ? rank2 : position, who, country: flag, score };
          }
          row.insertCell().textContent = world2 ? rank2 : position;
          const nickname = document.createElement("bdi");
          nickname.textContent = who;
          const nameCell = row.insertCell();
          nameCell.append(nickname);
          picker.badge(nameCell, flag);
          const value = document.createElement("bdi");
          value.dir = distance ? "auto" : "ltr";
          value.textContent = metric;
          row.insertCell().append(value);
        });
        empty.textContent = tr(world2 ? "\u0417\u0434\u0435\u0441\u044C \u043F\u043E\u043A\u0430 \u043D\u0435\u0442 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u043E\u0432." : distance ? "\u041F\u043E\u043A\u0430 \u043D\u0435\u0442 \u0437\u0430\u0435\u0437\u0434\u043E\u0432 \u0432 \u0440\u0430\u043B\u043B\u0438." : "\u041F\u043E\u043A\u0430 \u043D\u0438\u043A\u0442\u043E \u043D\u0435 \u0444\u0438\u043D\u0438\u0448\u0438\u0440\u043E\u0432\u0430\u043B \u0432 \u0441\u043F\u0440\u0438\u043D\u0442\u0435.");
        empty.hidden = body.rows.length > 0;
        more.disabled = false;
        more.hidden = !world2 || nextOffset >= total || !rows.length;
        setSelf(entry || (append && ownRow ? own : null), total);
        if (near) revealSelf(false);
        if (append && body.rows.length > before) body.rows[before].scrollIntoView({ block: "nearest" });
      }
      function labels() {
        const dir = langCode() === "ar" ? "rtl" : "ltr";
        dock.dir = layer.dir = dir;
        picker.labels();
        picker.badge(edit, driverBook.country());
        edit.querySelector("bdi").textContent = driverBook.name || tr("\u0413\u043E\u0441\u0442\u044C");
        edit.title = tr("\u0421\u043C\u0435\u043D\u0438\u0442\u044C \u0438\u043C\u044F \u0438\u043B\u0438 \u0441\u0442\u0440\u0430\u043D\u0443");
        edit.setAttribute("aria-label", edit.textContent.trim() + " \xB7 " + edit.title);
        rank.querySelector("span").textContent = get("recordsTitle").textContent = tr("\u0422\u0430\u0431\u043B\u0438\u0446\u0430 \u0440\u0435\u043A\u043E\u0440\u0434\u043E\u0432");
        get("nameTitle").textContent = tr("\u041A\u0430\u043A \u0442\u0435\u0431\u044F \u043D\u0430\u0437\u044B\u0432\u0430\u0442\u044C?");
        get("nameHint").textContent = tr("\u0412 \u0442\u0430\u0431\u043B\u0438\u0446\u0435 \u0440\u0435\u043A\u043E\u0440\u0434\u043E\u0432 \u2014 \u0442\u0432\u043E\u0451 \u043B\u0443\u0447\u0448\u0435\u0435 \u0432\u0440\u0435\u043C\u044F \u0432 \u0441\u043F\u0440\u0438\u043D\u0442\u0435 \u0438 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0434\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u044F \u0432 \u0431\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u043C \u0440\u0430\u043B\u043B\u0438.");
        field.placeholder = tr("\u0418\u043C\u044F \u0438\u043B\u0438 \u043D\u0438\u043A");
        field.setAttribute("aria-label", field.placeholder);
        confirm.querySelector("span").textContent = tr("\u0414\u0430\u043B\u044C\u0448\u0435");
        get("driverSkip").textContent = tr("\u0415\u0445\u0430\u0442\u044C \u0431\u0435\u0437 \u0438\u043C\u0435\u043D\u0438");
        get("driverCancel").textContent = get("recordsBack").textContent = tr("\u041D\u0430\u0437\u0430\u0434");
        get("recordPerson").textContent = tr("\u0418\u043C\u044F");
        get("rankRally").querySelector("span").textContent = tr("\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0440\u0430\u043B\u043B\u0438");
        get("rankSprint").querySelector("span").textContent = tr("\u0421\u043F\u0440\u0438\u043D\u0442");
        get("shareLabel").textContent = tr("\u041F\u0443\u0431\u043B\u0438\u043A\u043E\u0432\u0430\u0442\u044C \u043C\u043E\u0438 \u0440\u0435\u043A\u043E\u0440\u0434\u044B");
        get("shareHint").textContent = tr("\u0418\u043C\u044F, \u0444\u043B\u0430\u0433 \u0438 \u0440\u0435\u043A\u043E\u0440\u0434\u044B \u0432\u0438\u0434\u043D\u044B \u0432\u0441\u0435\u043C. \u0414\u043B\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0441\u043F\u0440\u0438\u043D\u0442\u0430 \u0441\u0435\u0440\u0432\u0435\u0440 \u043F\u043E\u043B\u0443\u0447\u0430\u0435\u0442 \u0437\u0430\u043F\u0438\u0441\u044C \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u044F \u043C\u0430\u0448\u0438\u043D\u043E\u0439.");
        get("rankWorld").textContent = tr("\u0412 \u043C\u0438\u0440\u0435");
        get("rankLocal").textContent = tr("\u041D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0435");
        get("rankRefresh").title = tr("\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0442\u0430\u0431\u043B\u0438\u0446\u0443");
        get("rankRefresh").setAttribute("aria-label", get("rankRefresh").title);
        more.textContent = tr("\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0435\u0449\u0451");
        get("rankLabel").textContent = tr("\u0412\u0430\u0448\u0435 \u043C\u0435\u0441\u0442\u043E");
        top.title = tr("\u041A \u043B\u0438\u0434\u0435\u0440\u0430\u043C");
        top.setAttribute("aria-label", top.title);
        pin.title = tr("\u041A \u043C\u043E\u0435\u043C\u0443 \u043C\u0435\u0441\u0442\u0443");
        hint();
        if (!board.hidden) paintBoard();
      }
      function enter(naming) {
        if (!layer.hidden) return;
        first = driverBook.name === null;
        layer.hidden = false;
        layer.scrollTop = 0;
        form.hidden = !naming;
        board.hidden = naming;
        document.body.classList.add("driverPage");
        dock.hidden = get("chooseMode").hidden = true;
        openPage();
        labels();
        if (naming) {
          field.value = driverBook.name || "";
          share.checked = onlineBoard.consent() === "yes" || !field.value;
          share.onchange = () => {
            share.dataset.manual = "true";
          };
          delete share.dataset.manual;
          get("driverCancel").hidden = first;
          field.oninput();
          if (!phoneLayout) {
            field.focus({ preventScroll: true });
            field.select();
          }
        } else get(distance ? "rankRally" : "rankSprint").focus({ preventScroll: true });
      }
      function close() {
        ++sequence;
        const backTo = board.hidden ? edit : rank;
        picker.hide();
        layer.hidden = form.hidden = board.hidden = true;
        document.body.classList.remove("driverPage");
        dock.hidden = get("chooseMode").hidden = false;
        labels();
        closePage(first);
        if (!first) backTo.focus({ preventScroll: true });
      }
      function set(text, code) {
        driverBook.choose(text, code);
        onlineBoard.choose(driverBook.name, share.checked);
        close();
      }
      field.oninput = (e) => {
        if (!e?.isComposing && Array.from(field.value).length > 20) field.value = Array.from(field.value).slice(0, 20).join("");
        if (!share.dataset.manual) share.checked = onlineBoard.consent(driverBook.clean(field.value)) !== "no" && (onlineBoard.consent(driverBook.clean(field.value)) === "yes" || !driverBook.name || driverBook.clean(field.value) !== driverBook.name);
        confirm.disabled = !driverBook.valid(driverBook.clean(field.value));
      };
      field.oncompositionend = () => field.oninput();
      form.onsubmit = (e) => {
        e.preventDefault();
        const name = driverBook.clean(field.value);
        if (driverBook.valid(name)) {
          field.value = name;
          field.blur();
          form.hidden = true;
          layer.scrollTop = 0;
          picker.show(driverBook.country(name));
        }
      };
      get("driverSkip").onclick = () => set("");
      get("driverCancel").onclick = get("recordsBack").onclick = close;
      edit.onclick = () => enter(true);
      rank.onclick = () => enter(false);
      return {
        labels,
        get open() {
          return !layer.hidden;
        },
        offer() {
          if (driverBook.name === null || onlineBoard.enabled && driverBook.name && onlineBoard.consent() === null) enter(true);
        },
        escape() {
          if (picker.open) backToName();
          else if (first) set("");
          else close();
        }
      };
    }
    function buildForest(THREE, scene, roadX2, lightUniforms2, widening = outerWidening, surface = null) {
      let seed = 277390421;
      function rand() {
        seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
        return seed / 4294967296;
      }
      const between = (lo, hi) => lo + (hi - lo) * rand(), int = (n) => rand() * n | 0;
      const tau = Math.PI * 2, sin2 = Math.sin, cos2 = Math.cos;
      function sheet(w2, h2) {
        const canvas = document.createElement("canvas");
        canvas.width = w2;
        canvas.height = h2;
        return canvas.getContext("2d");
      }
      function atlas(ctx, wrap = false) {
        const tex = new THREE.CanvasTexture(ctx.canvas);
        tex.premultiplyAlpha = true;
        tex.flipY = false;
        tex.anisotropy = 2;
        if (wrap) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        return tex;
      }
      function ink(q, r, g, b) {
        q.fillStyle = "rgb(" + (r | 0) + "," + (g | 0) + "," + (b | 0) + ")";
      }
      function oval(q, x, y, w2, h2, ang = 0) {
        q.beginPath();
        q.ellipse(x, y, w2, h2, ang, 0, tau);
        q.fill();
      }
      function stroke(q, x, y, u2, v, r, c) {
        q.strokeStyle = c;
        q.lineWidth = r;
        q.beginPath();
        q.moveTo(x, y);
        q.lineTo(u2, v);
        q.stroke();
      }
      const needles = sheet(1024, 1024);
      function paintBough(q, variant) {
        const ridge = (u2) => 102 + 6 * cos2(u2 * 8 + variant) - 15 * sin2(u2 * Math.PI) + 26 * u2 * u2;
        q.save();
        q.beginPath();
        q.rect(5, 5, 502, 246);
        q.clip();
        q.lineCap = "round";
        const leaf = (x, y, r, d, tint) => {
          const dx = r * cos2(d), dy = r * sin2(d);
          stroke(q, x, y, x + dx, y + dy, 1.8, "#302f23");
          let v = between(0.65, 1.32) * tint;
          for (let side of [-1, 1]) {
            q.beginPath();
            for (let j = 0; j < 20; j++) {
              const a = j / 20, b = d + side * between(0.3, 1.42), l = between(4, 17) * (1 - 0.28 * a);
              q.moveTo(x + a * dx, y + a * dy);
              q.lineTo(x + a * dx + cos2(b) * l, y + a * dy + sin2(b) * l);
            }
            ink(q, v * 49, v * 64, v * 51);
            q.strokeStyle = q.fillStyle;
            q.lineWidth = between(0.85, 2.1);
            q.stroke();
            v *= 1.14;
          }
        };
        for (let i = 0; i < 45; i++) {
          const u2 = i / 45, x = u2 * 446 + 5, y = ridge(u2);
          stroke(q, x - 2, y, x + 13, ridge(u2 + 0.022), 12 * (1 - u2) + 2, "#48382e");
        }
        const clumps = [];
        for (let i = 0; i < 36; i++) {
          const u2 = i / 38, x = u2 * 446 + 4, y = ridge(u2);
          const len = (0.72 + 0.35 * sin2(Math.PI * u2)) * between(45, 133) * (1 - 0.59 * u2 * u2);
          const a = between(0.54, 1.72), dx = cos2(a) * len, dy = sin2(a) * len;
          stroke(q, x, y, x + dx, y + dy, 2.5, "#3b3426");
          for (let k = 0; k < 11; k++) {
            const f = k / 11, ang = a + (k % 2 * 2 - 1) * between(0.4, 1.3);
            leaf(x + dx * f, y + dy * f, between(15, 42) * (1 - 0.44 * f), ang, between(0.7, 1.1));
          }
          leaf(x + dx, y + dy, between(13, 25), a - 0.23, 1.1);
          const amount = variant < 6 ? 1 : 0.6;
          if (rand() < 0.77 * amount) clumps.push([x + dx * 0.42, y + dy * 0.42, len * 0.21 * amount, a - 0.33]);
        }
        for (let i = 0; i < 92; i++) {
          const u2 = i / 92;
          leaf(8 + u2 * 454, ridge(u2), between(18, 55), between(-1.6, 0.25), 1.1);
        }
        function snow(x, y, r, angle) {
          const size = r * between(0.89, 1.34);
          const brightness = between(0.9, 1.07);
          for (let j = 0; j < 12; j++) {
            const f = 1 - j / 12, g = 1 - f;
            const c = brightness * (125 + g * 121 + between(-6, 7));
            ink(q, c * 0.97, c * 0.995, c * 1.04);
            oval(
              q,
              x + between(-3, 3),
              y + (f - 0.5) * size * 0.88,
              Math.max(2, size * (1.12 - 0.4 * g * g) + between(-2, 3)),
              size * between(0.42, 0.64) * (1 - 0.52 * g),
              angle
            );
          }
        }
        for (const c of clumps) snow(...c);
        const weight = [1, 0.98, 0.62, 0.75, 1.1, 0.86, 0.27, 0.39][variant];
        for (let i = 0; i < 37; i++) {
          const u2 = i / 37, x = u2 * 459 + 6;
          const r = between(24, 49) * weight * (1 - 0.53 * u2 * u2);
          if (weight > 0.5 || rand() < 0.57)
            snow(x, ridge(u2) - r * 0.67 + between(-8, 7), r, between(-0.31, 0.43) + u2 * 0.16);
        }
        for (let j = 0; j < 280; j++) {
          const x = between(20, 467), y = ridge(x / 465) + between(-12, 64);
          const b = between(130, 234);
          ink(q, b, b, b + 4);
          oval(q, x, y, between(0.6, 2.6), between(0.5, 1.9));
        }
        q.restore();
      }
      for (let i = 0; i < 8; i++) {
        needles.save();
        needles.translate(i % 2 * 512, (i >> 1) * 256);
        paintBough(needles, i);
        needles.restore();
      }
      const crowns = sheet(1024, 1024);
      for (let t = 0; t < 4; t++) {
        const q = crowns;
        q.save();
        q.translate(t * 256, 0);
        q.beginPath();
        q.rect(5, 5, 246, 1014);
        q.clip();
        q.fillStyle = "#504339";
        q.beginPath();
        q.moveTo(121, 1018);
        q.lineTo(129, 9);
        q.lineTo(135, 1018);
        q.fill();
        const extent = [930, 570, 820, 985][t];
        for (let i = 0; i < 120; i++) {
          let m = i / 120, h2 = extent * (1 - m);
          const side = i % 2 ? 1 : -1;
          const len = 112 * Math.pow(1 - m, 0.65) * between(0.43, 1.13);
          q.save();
          q.translate(127 + sin2(h2 * 0.021) * 3, h2 + 12);
          q.scale(side, 1);
          q.rotate(between(-0.15, 0.42));
          const b = int(8);
          q.drawImage(
            needles.canvas,
            b % 2 * 512,
            (b >> 1) * 256,
            512,
            256,
            0,
            -len * 0.24,
            len,
            len * 0.7
          );
          q.restore();
        }
        q.restore();
      }
      const bark = sheet(256, 512);
      bark.fillStyle = "#806653";
      bark.fillRect(0, 0, 256, 512);
      for (let i = 0; i < 13500; i++) {
        const x = rand() * 256, y = rand() * 512;
        const r = between(0.38, 1.53);
        ink(bark, 117 * r + 7, 96 * r + 10, 76 * r + 11);
        const w2 = between(0.6, 4), h2 = between(1.3, 17), a = between(-0.28, 0.25);
        oval(bark, x, y, w2, h2, a);
        if (y < 18) oval(bark, x, y + 512, w2, h2, a);
        if (y > 494) oval(bark, x, y - 512, w2, h2, a);
      }
      const boughTex = atlas(needles), crownTex = atlas(crowns), woodTex = atlas(bark, true);
      function material(map, barkMode, transition = false) {
        return new THREE.ShaderMaterial({
          uniforms: { ...lightUniforms2, forestAlbedo: { value: map } },
          side: barkMode ? THREE.FrontSide : THREE.DoubleSide,
          vertexShader: `
        ${LANTERN_VERTEX}
        attribute float shade;
        varying vec3 vSurface, vTreeNormal;
        varying vec2 vTreeUv;
        varying float vShade;
        ${transition ? "flat varying float vCover;" : ""}
        void main(){
          mat4 tree = modelMatrix * instanceMatrix;
          vec4 p = tree * vec4(position,1.);
          vSurface=p.xyz;
          vTreeNormal=normalize(mat3(tree)*normal);
          vTreeUv=uv;
          vShade=shade*instanceColor.r;
          gl_Position=projectionMatrix*viewMatrix*p;
#ifdef LANTERN_CURVE
          ${lastLantern ? "if(lanternArc.w>0. && -p.z>lanternArc.x)gl_Position=projectionMatrix*viewMatrix*vec4(lanternProject(p.xyz),p.w);" : ""}
#endif
          ${transition ? `
          // A whole tree shares its root and coverage, even across draws.
          // Positive tags select branches, negative tags the matching card.
          float tag=instanceColor.g;
          vCover=1.;
          if(tag!=0.){
            float radius=abs(tag);
            float halfWidth=radius<16.?4.:6.;
            float d=distance(tree[3].xz,cameraPosition.xz);
            float f=1.-smoothstep(radius-halfWidth,radius+halfWidth,d);
            vCover=tag>0.?f:f-1.;
            if(vCover==0.)gl_Position=vec4(2.,2.,2.,1.);
          }` : ""}
        }
      `,
          fragmentShader: `
        ${WORLD_LIGHT}
        uniform sampler2D forestAlbedo;
        varying vec3 vSurface, vTreeNormal;
        varying vec2 vTreeUv;
        varying float vShade;
        ${transition ? "flat varying float vCover;" : ""}
        void main(){
          vec4 sampleTree=texture2D(forestAlbedo,vTreeUv);
          ${transition ? `
          // Complementary screen-door masks keep depth writes opaque.
          // Both passes pick the same pixel, with no animated noise.
          if(abs(vCover)<1.){
            float n=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
            if(vCover>0.?n>=vCover:n<1.+vCover)discard;
          }` : ""}
          vec3 n=normalize(vTreeNormal);
          ${barkMode ? `
          vec3 base=sampleTree.rgb;
          float snowCover = smoothstep(.54,.91,n.y + .44*(base.g-.37));
          base=mix(base,vec3(.85,.87,.9),snowCover);
          ` : `
          if(sampleTree.a<0.37) discard;
          vec3 base=sampleTree.rgb/max(.001,sampleTree.a);
          n=normalize(n+vec3(0.,max(.0,base.g-.27)*.62,0.));
          `}
          vec3 albedo=base*base;
          vec3 col=albedo * vShade * winterLight(vSurface,n);
          // Pass the last rows of treetops into the same mist as the sky.
          vec3 ray=vSurface-cameraPosition;
          float d=length(ray);
          float dissolve=clearing*smoothstep(19.,76.,d)*smoothstep(.0,.21,ray.y/max(d,.01));
          gl_FragColor=vec4(winterFog(col*(1.-dissolve),vSurface),1.);
          #include <colorspace_fragment>
        }
      `
        });
      }
      const barkMaterial = material(woodTex, true), leafMaterial = material(boughTex, false), farMaterial = material(crownTex, false);
      function batch() {
        const points = [], normals = [], uvs = [], shades = [], indices = [];
        return {
          point(x, y, z, nx, ny, nz, u2, v, shade) {
            points.push(x, y, z);
            normals.push(nx, ny, nz);
            uvs.push(u2, v);
            shades.push(shade);
            return shades.length - 1;
          },
          quad(a, b, c, d) {
            indices.push(a, b, d, b, c, d);
          },
          get length() {
            return shades.length;
          },
          geometry() {
            const g = new THREE.BufferGeometry();
            function attr(name, ar, n) {
              g.setAttribute(name, new THREE.Float32BufferAttribute(ar, n));
            }
            attr("position", points, 3);
            attr("normal", normals, 3);
            attr("uv", uvs, 2);
            attr("shade", shades, 1);
            g.setIndex(indices);
            return g;
          }
        };
      }
      function stick(g, p, q, r0, r1, steps, shade) {
        const axis = q.clone().sub(p).normalize();
        const ref = Math.abs(axis.y) > 0.96 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const a = ref.cross(axis).normalize(), b = axis.clone().cross(a);
        const dist = q.distanceTo(p), start = g.length;
        for (let i = 0; i <= steps; i++) {
          const theta = tau * i / steps;
          const f = a.clone().multiplyScalar(cos2(theta)).addScaledVector(b, sin2(theta));
          const u2 = i / steps * Math.max(0.2, 6 * r0);
          g.point(p.x + r0 * f.x, p.y + r0 * f.y, p.z + r0 * f.z, f.x, f.y, f.z, u2, p.y * 0.53, shade);
          g.point(q.x + r1 * f.x, q.y + r1 * f.y, q.z + r1 * f.z, f.x, f.y, f.z, u2, p.y * 0.53 + 0.53 * dist, shade);
          if (i) {
            let s = start + 2 * (i - 1);
            g.quad(s, s + 2, s + 3, s + 1);
          }
        }
      }
      function fir(g, base, theta, l, tip, b, shade) {
        const dx = cos2(theta), dz = sin2(theta), tilt2 = between(0.64, 1.11);
        const bend = between(-0.14, 0.14), sliceY = (b >> 1) * 0.25, sliceX = b % 2 * 0.5;
        for (const side of [-1, 1]) {
          const start = g.length;
          for (const u2 of [0, 0.5, 1]) {
            const mid = l * (u2 * 0.88 + u2 * u2 * 0.12);
            const x = base.x + mid * dx - bend * mid * u2 * dz, z = base.z + mid * dz + bend * mid * u2 * dx;
            const y = base.y + l * (tip * u2 - 0.18 * u2 * u2 + 0.035 * sin2(Math.PI * u2));
            const reach = l * (0.34 + 0.2 * sin2(Math.PI * u2));
            const nx = 0.43 * dx - 0.6 * side * dz, nz = 0.43 * dz + 0.6 * side * dx;
            for (let v = 0; v <= 1; v++) {
              const cross = (v - 0.3) * reach, sideDist = side * cross * sin2(tilt2);
              g.point(
                x - dz * sideDist,
                y - cross * cos2(tilt2),
                z + dx * sideDist,
                nx,
                0.72 - 0.48 * v,
                nz,
                sliceX + 0.5 * u2,
                sliceY + 0.25 * v,
                shade * (u2 < 0.1 ? 0.35 : 1) * (1 - v * 0.44)
              );
            }
          }
          g.quad(start, start + 2, start + 3, start + 1);
          g.quad(start + 2, start + 4, start + 5, start + 3);
        }
      }
      const V2 = (x, y, z) => new THREE.Vector3(x, y, z);
      const treeProfiles = [];
      function boughDepth(src) {
        const g = new THREE.BufferGeometry(), idx = [];
        const p = src.getAttribute("position"), t = src.getAttribute("uv");
        if (p.count % 6 !== 0) throw Error("branch layout");
        g.setAttribute("position", p);
        g.setAttribute("uv", t);
        for (let i = 0; i < p.count; i += 6) idx.push(i, i + 4, i + 1, i + 4, i + 5, i + 1);
        g.setIndex(idx);
        return g;
      }
      const mirrorTrunks = [];
      function tree(i) {
        const g = batch(), leaf = batch(), pine = i >= 5;
        const height = between(11.5, 16.3), radius = pine ? between(0.13, 0.25) : between(0.115, 0.19);
        const offsetX = between(-0.55, 0.55), offsetZ = between(-0.51, 0.51);
        function center(y) {
          return V2(offsetX * y / height + 0.03 * sin2(y * 0.94), y, offsetZ * y / height + 0.04 * cos2(y * 0.74));
        }
        treeProfiles[i] = { center, radius, height };
        const trunk = [-0.5, 0.2, 0.65, 1.85, 3.8, 6, 9, 11, height];
        for (let j = 1; j < trunk.length; j++) {
          const r = (y) => radius * (1 - y / height) * (y < 0 ? 1.7 : y < 0.6 ? 1.22 : 1) + 0.018;
          const a = trunk[j - 1], b = trunk[j];
          stick(g, center(a - 0.016), center(b + 0.016), r(a), r(b), 9, pine ? 0.89 : 0.58);
        }
        mirrorTrunks[i] = g.geometry();
        const start = pine ? between(5.1, 10.2) : between(0.85, 2.15);
        const span = between(1.77, 2.75);
        let angle = rand() * tau;
        for (let y = start; y < height; y += between(0.39, 0.84)) {
          const f = (height - y) / (height - start), count = 5 + int(4);
          const length = span * Math.pow(f, 0.69) * between(0.77, 1.23);
          angle += between(0.32, 1.05);
          for (let k = 0; k < count; k++) {
            const a = tau * k / count + angle + between(-0.25, 0.25);
            const b = rand() < 0.13 ? 6 + int(2) : int(6);
            const len = length * between(0.67, 1.13);
            const p = center(y + between(-0.19, 0.19));
            fir(leaf, p, a, len, between(-0.13, 0.22) + 0.2 * (1 - f), b, between(0.48, 0.97));
            if (y < 5 && k % 2 === 0) {
              const base = p.clone().add(V2(0.38 * len * cos2(a), -0.02, 0.38 * len * sin2(a)));
              fir(leaf, base, a + between(-0.93, 0.93), len * 0.61, between(-0.25, 0.03), 6 + int(2), 0.62);
            }
          }
        }
        for (let y = between(0.6, 2.4); y < start + 1.5; y += between(0.33, 0.84)) {
          const count = 2 + int(4);
          for (let k = 0; k < count; k++) {
            const a = rand() * tau, L = y > 2 ? between(0.18, 1.88) : between(0.13, 0.46);
            const p = center(y + between(-0.2, 0.2));
            const delta = V2(L * cos2(a), L * between(-0.23, 0.56), L * sin2(a));
            const mid = p.clone().addScaledVector(delta, 0.51), q = p.clone().add(delta);
            mid.y += between(-0.13, 0.12);
            q.y += between(-0.12, 0.18);
            stick(g, p, mid, 0.037, 0.023, 4, 0.9);
            stick(g, mid, q, 0.024, 4e-3, 4, 0.93);
            for (let t = 0; t < 3 && L > 0.5; t++) {
              const root = p.clone().lerp(mid, between(0.8, 1.05));
              const dir = a + between(-1.38, 1.38), r = between(0.13, 0.64);
              stick(g, root, root.clone().add(V2(cos2(dir) * r, between(-0.23, 0.41), sin2(dir) * r)), 0.014, 2e-3, 3, 0.91);
            }
          }
        }
        return [[g.geometry(), barkMaterial], [leaf.geometry(), leafMaterial]];
      }
      function underbrush() {
        const g = batch();
        for (let i = 0; i < 8; i++) {
          const a = rand() * tau, h2 = between(0.39, 1.2), reach = between(0.23, 0.94);
          const base = V2(between(-0.19, 0.19), -0.17, between(-0.18, 0.18));
          const head = V2(cos2(a) * reach, h2, sin2(a) * reach);
          stick(g, base, head, 0.017, 3e-3, 3, 0.59);
          for (let j = 0; j < 4; j++) {
            const p = base.clone().lerp(head, between(0.35, 0.9));
            const b = a + between(-1.7, 1.7);
            stick(g, p, p.clone().add(V2(0.21 * cos2(b), between(0.1, 0.43), 0.21 * sin2(b))), 9e-3, 1e-3, 3, 0.7);
          }
        }
        return [[g.geometry(), barkMaterial]];
      }
      function far(idx) {
        const g = batch();
        for (let i = 0; i < 2; i++) {
          const a = Math.PI * 0.5 * i, dx = cos2(a), dz = sin2(a);
          const start = g.length;
          for (let j = 0; j <= 2; j++) {
            const v = j - 1;
            const x = v * 2.83 * dx, z = v * 2.83 * dz;
            const u2 = (idx + j * 0.5) / 4;
            g.point(x, -0.3, z, v * dx, 0.61, v * dz, u2, 1, 0.62);
            g.point(x, 16, z, v * dx, 0.91, v * dz, u2, 0, 0.62);
          }
          g.quad(start, start + 2, start + 3, start + 1);
          g.quad(start + 2, start + 4, start + 5, start + 3);
        }
        return [[g.geometry(), farMaterial]];
      }
      const variants = Array.from({ length: 9 }, (_, i) => tree(i));
      variants.push(underbrush(), far(0), far(1), far(2), far(3));
      const treeCounts = [0, 0];
      function treeSample(n) {
        n = Math.imul(n ^ n >>> 16, 2146121005);
        n = Math.imul(n ^ n >>> 15, 2221713035);
        return ((n ^ n >>> 16) >>> 0) / 4294967296;
      }
      function setback(side) {
        const lane = side > 0 ? 1 : 0, n = treeCounts[lane]++;
        const keep = Math.floor(5 * treeSample(1831 + Math.floor(n / 5) + lane * 45271));
        return n % 5 === keep ? 0 : 0.82 + 0.36 * treeSample(91787 + n + lane * 33739);
      }
      if (lightPhone) for (let k = 0; k < 9; k++) {
        const [trunk, leaf] = variants[k];
        trunk[0].userData.beamDepth = mirrorTrunks[k];
        leaf[0].userData.beamDepth = boughDepth(leaf[0]);
      }
      const streaming = typeof endless !== "undefined" && endless;
      const chunks = [], blockLength = 36;
      const tempMatrix = new THREE.Matrix4(), tempColor = new THREE.Color(), tempScale = V2(1, 1, 1);
      function makeBlock() {
        const group2 = new THREE.Group();
        scene.add(group2);
        chunks.push(group2);
        if (!streaming) return { group: group2 };
        const meshes = variants.map((parts, i) => {
          const capacity = i < 9 ? 64 : i === 9 ? 44 : 128;
          let first;
          return parts.map(([geo, mat]) => {
            const mesh = new THREE.InstancedMesh(geo, mat, first ? 0 : capacity);
            if (first) {
              mesh.instanceMatrix = first.instanceMatrix;
              mesh.instanceColor = first.instanceColor;
            } else {
              first = mesh;
              mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
              mesh.setColorAt(0, tempColor);
              mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
            }
            group2.add(mesh);
            return mesh;
          });
        });
        return { group: group2, meshes, trees: [] };
      }
      function fillBlock(slot, s0) {
        const { group: group2, meshes, trees } = slot;
        group2.name = "Woodland " + s0;
        group2.userData.forestStart = s0;
        const instances = streaming ? null : variants.map(() => []);
        const story = streaming && lastLantern && trackDistance(s0 + blockLength) > 20300 && trackDistance(s0) < 62e3;
        let treeIndex = 0, brushIndex = 0;
        const waveBlock = story && trackDistance(s0 + blockLength) > lanternWaveStart;
        function waveStand(m, side, depth) {
          const d = m - waveForestStart;
          if (d < 0) return false;
          if (m >= waveForestFull) return true;
          const progress = smoothEdge(0, 300, d);
          const phase = rallySeed % 107 * 0.041;
          const sweep = d * (side < 0 ? 0.153 : 0.126) + 0.55 * sin2(0.073 * d + phase + side) + (side < 0 ? -0.75 : -2.61);
          const stand = cos2(sweep) + 0.22 * cos2(0.211 * d + phase - side);
          if (stand < 0.31 - 1.54 * smoothEdge(0, 198, d)) return false;
          return depth < 12.5 + 37.5 * progress + 1.3 * stand;
        }
        function keepPlant(kind, s) {
          const brush2 = kind === 9, index = brush2 ? brushIndex++ : treeIndex++;
          const density = lanternDensity(trackDistance(s), brush2);
          if (density <= 0 || density >= 1) return density >= 1;
          const key = Math.imul(s0 / blockLength, 2654435761) ^ Math.imul(Math.floor(index / 5), 1779033703) ^ rallySeed ^ (brush2 ? 97196423 : 1013904242);
          const phase = Math.floor(5 * treeSample(key));
          const rank = (index + phase) % 5;
          return rank + treeSample(key ^ Math.imul(rank + 1, 1759714724)) < 5 * density;
        }
        if (streaming) {
          const block = s0 / blockLength;
          seed = treeSample(Math.imul(block, 2654435761) ^ rallySeed ^ 1220483493) * 4294967296;
          treeCounts[0] = block * 95 + (block > 0 ? 2 : 0);
          treeCounts[1] = block * 95 + (block > 0 ? 1 : 0);
          trees.length = 0;
          for (const parts of meshes) parts[0].count = 0;
        }
        function place(kind, s, side, x, r, h2, shade, y = 0.34) {
          const angle = rand() * tau;
          let distance = x + (kind === 9 ? 0 : setback(side));
          if (waveBlock) {
            const m = trackDistance(s);
            if (!waveStand(m, side, distance)) return;
            if (m < 62e3 && distance < 19 && kind < 9) {
              const inset = waveWoodland(m) * (1 - smoothEdge(11, 19, distance));
              const edge = 6.57 + 0.56 * (distance - 7.08);
              distance += (edge - distance) * inset;
              if (distance < 8.05) {
                const i = lampSlot(s), lamp = lampFixture(i);
                const wire = side > 0 ? wireSite(Math.round((s + 14) / 36)) : null;
                if (lamp.active !== false && (i % 2 === 0 ? -1 : 1) === side && Math.abs(lamp.s - s) < 1.35 || wire !== null && Math.abs(wire - s) < 1.35) distance = 8.05;
              }
            }
          }
          const shift = distance < 12.5 ? widening(s, side) * Math.min(1, (12.5 - distance) / 4) : 0;
          const clearance = kind === 9 ? 0 : bendTreeSetback(s);
          let off = side * (distance + shift + clearance), ground;
          const gap = gladeWidth(s, side, true);
          if (gap > 0) {
            const seed2 = s * 15431 + x * 971 + side * 3313 | 0;
            const pick = treeSample(seed2), spread = treeSample(seed2 + 78927);
            const open = Math.min(1, gap / 18);
            if (kind === 9) {
              if (pick < open * 0.89) return;
              off += side * gap * (0.57 + 0.48 * spread);
            } else {
              if (kind >= 10) off += side * open * (3 + spread * 8);
              if (kind < 9 && h2 > 0.73 && pick < 0.069 * open) {
                off += side * gap * (0.93 + 0.26 * spread);
              }
              if (surface) ground = surface(s, off);
              const edge = ground ? ground.edge : 4.86 + widening(s, side);
              if (Math.abs(off) - edge < gap + open * pick * 3.2) return;
            }
          }
          if (story && !waveBlock && !keepPlant(kind, s)) return;
          const level = roadLevel(s, off);
          const root = surface ? Math.min(level + y, (ground || surface(s, off)).worldHeight - 0.025) : level + y;
          const worldX = roadX2(s) + off;
          const mat = (streaming ? tempMatrix : new THREE.Matrix4()).makeRotationY(angle);
          mat.scale(tempScale.set(r, h2, r));
          if (streaming) mat.setPosition(Math.fround(worldX), root, Math.fround(-s));
          else mat.setPosition(worldX, root, -s);
          if (kind !== 9) {
            const profile = treeProfiles[kind], level2 = 0.55 / h2;
            const base = (profile ? profile.center(level2) : tempScale.set(0, 0, 0)).applyMatrix4(mat);
            const flare = 1 + 0.22 * Math.max(0, Math.min(1, (0.65 - level2) / 0.45));
            const trunkRadius = profile ? profile.radius * (1 - level2 / profile.height) * flare + 0.018 : 0.14;
            registerTree(base.x, -base.z, r * trunkRadius, trees);
          }
          if (streaming) {
            const mesh = meshes[kind][0];
            mesh.setMatrixAt(mesh.count, mat);
            mesh.instanceColor.setXYZ(mesh.count, shade, shade, shade);
            mesh.count++;
          } else instances[kind].push([mat, shade]);
        }
        const empty = story && trackDistance(s0) >= 30300 && trackDistance(s0 + blockLength) <= waveForestStart;
        if (!empty) for (const side of [-1, 1]) {
          for (let j = 0; j < 10; j++) {
            const s = s0 + (j + rand()) * 3.6;
            const pine = rand() < 0.53;
            place(pine ? 5 + int(4) : int(5), s, side, between(7.43, 10.63), between(0.72, 1.2), between(0.75, 1.39), between(0.86, 1.16));
          }
          for (let j = 0; j < 7; j++) {
            const s = s0 + between(0, 36);
            place(int(5), s, side, between(7.08, 12.21), between(0.3, 0.67), between(0.18, 0.58), between(0.81, 1.14));
          }
          for (let j = 0; j < 14; j++) {
            const s = s0 + (j + rand()) * (36 / 14);
            place(rand() < 0.45 ? 5 + int(4) : int(5), s, side, between(10.3, 16), between(0.87, 1.35), between(0.8, 1.57), between(0.49, 0.82));
          }
          for (let j = 0; j < 64; j++) {
            const s = s0 + between(0, 36), x = between(15.2, 46);
            place(10 + int(4), s, side, x, between(0.64, 1.54), between(0.6, 1.45), between(0.35, 0.67), 0.15);
          }
          for (let j = 0; j < 22; j++) {
            const s = s0 + between(0, 36);
            place(9, s, side, between(6.42, 12.11), between(0.32, 1), between(0.32, 1.03), between(0.51, 0.91), 0.42);
          }
        }
        if (s0 === 0) {
          place(2, 5.6, -1, 7.15, 0.58, 0.3, 1);
          place(7, 8.35, -1, 7.36, 1.15, 0.96, 1);
          place(2, 9.8, 1, 7.22, 0.67, 0.47, 0.94);
        }
        if (streaming) {
          for (const parts of meshes) {
            const first = parts[0], count = first.count;
            for (const attr of [first.instanceMatrix, first.instanceColor]) {
              attr.clearUpdateRanges();
              if (count) {
                attr.addUpdateRange(0, count * attr.itemSize);
                attr.needsUpdate = true;
              }
            }
            for (const mesh of parts) {
              mesh.count = count;
              mesh.visible = count > 0;
              mesh.computeBoundingSphere();
            }
          }
          return;
        }
        for (let i = 0; i < instances.length; i++) {
          const list = instances[i];
          if (!list.length) continue;
          for (const [geo, mat] of variants[i]) {
            const mesh = new THREE.InstancedMesh(geo, mat, list.length);
            for (let n = 0; n < list.length; n++) {
              const [matrix, tint] = list[n];
              mesh.setMatrixAt(n, matrix);
              mesh.setColorAt(n, new THREE.Color(tint, tint, tint));
            }
            group2.add(mesh);
          }
        }
      }
      function update(t, s) {
        for (const g of chunks) {
          const pos = g.userData.forestStart;
          g.visible = pos < s + 121 && pos + blockLength > s - 120;
        }
      }
      if (streaming) {
        const half = 6, size = 2 * half + 1, blocks = Array.from({ length: size }, makeBlock);
        const batches = Array(size);
        let active;
        update.ensure = (s) => {
          if (!Number.isFinite(s)) return;
          const center = Math.floor(s / blockLength);
          if (center === active) return;
          for (let j = 0; j < size; j++) {
            const index = center - half + j, block = blocks[(index % size + size) % size];
            const start = index * blockLength;
            if (block.group.userData.forestStart !== start) {
              fillBlock(block, start);
              replaceTreeBatches([block.trees]);
              block.bins = Array.from(trunkBins);
              block.trees.length = 0;
            }
            batches[j] = block.bins;
          }
          trunkBins.clear();
          for (const bins of batches) for (const [key, trees] of bins) {
            const tail = trunkBins.get(key);
            trunkBins.set(key, tail ? tail.concat(trees) : trees);
          }
          active = center;
          update(0, s);
        };
        update.ensure(0);
      } else {
        for (let s0 = -144; s0 < worldEnd; s0 += blockLength) fillBlock(makeBlock(), s0);
      }
      const rearModels = /* @__PURE__ */ new Map();
      for (let i = 0; i < mirrorTrunks.length; i++) {
        rearModels.set(variants[i][0][0], { geometry: mirrorTrunks[i], material: barkMaterial });
        rearModels.set(variants[i][1][0], { geometry: variants[10 + i % 4][0][0], material: farMaterial, distant: true });
      }
      const brush = variants[9][0][0], changed = [];
      const rearBlocks = chunks.map((group2) => {
        const entries = [];
        for (const mesh of group2.children) {
          const { geometry, material: material2 } = mesh, model = rearModels.get(geometry);
          if (model || geometry === brush) entries.push({ mesh, geometry, material: material2, model });
        }
        return { group: group2, entries };
      });
      let grove = null;
      function makeGrove() {
        const root = new THREE.Group(), visible = [];
        const transitionMaterials = /* @__PURE__ */ new Map([
          [barkMaterial, material(woodTex, true, true)],
          [leafMaterial, material(boughTex, false, true)],
          [farMaterial, material(crownTex, false, true)]
        ]);
        const dest = variants.map((parts, k) => {
          const cap = k >= 10 ? 2560 : k === 9 ? 300 : 420;
          let first;
          return parts.map(([g, m]) => {
            const mesh = new THREE.InstancedMesh(g, transitionMaterials.get(m), first ? 0 : cap);
            if (first) {
              mesh.instanceMatrix = first.instanceMatrix;
              mesh.instanceColor = first.instanceColor;
            } else {
              mesh.setColorAt(0, tempColor);
              first = mesh;
              mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
              mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
            }
            mesh.count = 0;
            mesh.visible = false;
            root.add(mesh);
            return mesh;
          });
        });
        const silhouettes = [0, 2, 3, 0, 2, 1, 1, 1, 1];
        const kindByGeometry = new Map(variants.map((parts, k) => [parts[0][0], k]));
        const blocks = chunks.map((group2) => ({ group: group2, sources: group2.children.map((mesh) => [mesh, kindByGeometry.get(mesh.geometry)]).filter((p) => p[1] !== void 0) }));
        let lastX = Infinity, lastZ = Infinity;
        function put(out, kind, mat, b, tint, tag) {
          const target = dest[out][0], at = target.count++, a = target.instanceMatrix.array, c = target.instanceColor.array;
          if (at >= a.length / 16) { target.count--; return; }
          const addr = 16 * at;
          for (let k = 0; k < 16; k++) a[addr + k] = mat[b + k];
          if (kind < 9 && out >= 10) a[addr + 5] *= treeProfiles[kind].height / 16;
          c[at * 3] = tint;
          c[at * 3 + 1] = tag;
          c[at * 3 + 2] = tint;
        }
        function build(camera) {
          const px2 = camera.position.x, pz2 = camera.position.z;
          const x = Math.round(px2 / 2) * 2, z = Math.round(pz2 / 2) * 2;
          if (x === lastX && z === lastZ) return;
          lastX = x;
          lastZ = z;
          for (const parts of dest) parts[0].count = 0;
          const maxRange = 115;
          for (const { group: group2, sources } of blocks) {
            const dz = group2.userData.forestStart + z + 18;
            if (Math.abs(dz) > maxRange + 19) continue;
            for (const [mesh, kind] of sources) {
              const mat = mesh.instanceMatrix.array, tint = mesh.instanceColor.array;
              for (let j = 0, b = 0; j < mesh.count; j++, b += 16) {
                const wx = mat[b + 12], wz = mat[b + 14], rx = wx - x, rz = wz - z, d2 = rx * rx + rz * rz;
                if (d2 > maxRange * maxRange) continue;
                if (kind < 9) {
                  const nearRoad = Math.abs(wx - roadX2(-wz)) < 12.5;
                  const radius = nearRoad ? 22 : 13;
                  const pad = (nearRoad ? 6 : 4) + 1.6;
                  const hasDetail = d2 < (radius + pad) ** 2, hasCard = d2 > (radius - pad) ** 2;
                  if (hasDetail) put(kind, kind, mat, b, tint[j * 3], hasCard ? radius : 0);
                  if (hasCard) put(10 + silhouettes[kind], kind, mat, b, tint[j * 3], hasDetail ? -radius : 0);
                } else if (kind === 9) {
                  if (d2 < 31.6 ** 2) put(kind, kind, mat, b, tint[j * 3], d2 > 16.4 ** 2 ? 24 : 0);
                } else put(kind, kind, mat, b, tint[j * 3], 0);
              }
            }
          }
          for (const parts of dest) {
            const first = parts[0], n = first.count;
            for (const a of [first.instanceMatrix, first.instanceColor]) {
              a.clearUpdateRanges();
              if (n) {
                a.addUpdateRange(0, n * a.itemSize);
                a.needsUpdate = true;
              }
            }
            for (const mesh of parts) {
              mesh.visible = !!n;
              mesh.count = n;
              if (n) mesh.computeBoundingSphere();
            }
          }
        }
        root.visible = false;
        scene.add(root);
        return function drawGrove(renderer2, camera) {
          build(camera);
          for (let k = 0; k < dest.length; k++) for (const mesh of dest[k]) mesh.renderOrder = detail.mobileDrive ? k >= 10 ? 3 : k === 9 ? 2 : 1 : 0;
          try {
            for (const group2 of chunks) if (group2.visible) {
              visible.push(group2);
              group2.visible = false;
            }
            root.visible = true;
            renderer2.render(scene, camera);
          } finally {
            root.visible = false;
            for (const group2 of visible) group2.visible = true;
            visible.length = 0;
          }
        };
      }
      update.renderFront = (renderer2, camera) => {
        if (!grove) grove = makeGrove();
        return grove(renderer2, camera);
      };
      update.renderRear = (renderer2, camera, compact = false) => {
        try {
          for (const { group: group2, entries } of rearBlocks) {
            if (!group2.visible) continue;
            const mid = Math.abs(group2.userData.forestStart + blockLength / 2 + camera.position.z);
            const distant = compact || mid > 33;
            for (const entry of entries) {
              const { mesh, model } = entry;
              if (!mesh.visible || model?.distant && !distant) continue;
              changed.push(entry);
              if (!model) {
                mesh.visible = false;
                continue;
              }
              if (!mesh.boundingSphere) mesh.computeBoundingSphere();
              mesh.geometry = model.geometry;
              mesh.material = model.material;
            }
          }
          renderer2.render(scene, camera);
        } finally {
          for (const { mesh, geometry, material: material2 } of changed) {
            mesh.geometry = geometry;
            mesh.material = material2;
            mesh.visible = true;
          }
          changed.length = 0;
        }
      };
      return update;
    }
    let snowProfile;
    function snowProfileMap(T2, roadX2) {
      if (snowProfile) return snowProfile;
      const rows = endless ? 1 : Math.ceil((worldEnd + 256) / 1024);
      const samples = new Float32Array(4 * 1024 * rows);
      for (let i = 0; i < samples.length; i += 4) {
        const s = i / 4 - 128;
        samples[i] = roadX2(s);
        samples[i + 1] = roadLevel(s);
        samples[i + 2] = roadTilt(s);
        samples[i + 3] = roadSlope(s);
      }
      snowProfile = new T2.DataTexture(samples, 1024, rows, T2.RGBAFormat, T2.FloatType);
      snowProfile.needsUpdate = true;
      return snowProfile;
    }
    let snowCentre = null;
    function streamSnowProfile(s) {
      if (!snowProfile) return;
      const centre = Math.floor(s / 128) * 128;
      if (snowCentre === centre) return;
      const a = snowProfile.image.data;
      for (let p = centre - 512; p < centre + 512; p++) {
        if (snowCentre !== null && p >= snowCentre - 512 && p < snowCentre + 512) continue;
        const j = (p + 128 & 1023) * 4;
        a[j] = roadX(p);
        a[j + 1] = roadLevel(p);
        a[j + 2] = roadTilt(p);
        a[j + 3] = roadSlope(p);
      }
      snowCentre = centre;
      snowProfile.needsUpdate = true;
    }
    const snowTerrainGLSL = `
 uniform highp sampler2D centreline;
 vec4 snowPath(float s){
   int i=int(floor(s))+128;
   int n=textureSize(centreline,0).y*1024;
   int ia=(i+n)%n,ib=(ia+1)%n;
   vec4 a=texelFetch(centreline,ivec2(ia%1024,ia/1024),0);
   vec4 b=texelFetch(centreline,ivec2(ib%1024,ib/1024),0);
   return mix(a,b,fract(s));
 }
 float snowBase(vec2 xz){
   vec4 row=snowPath(-xz.y);
   float off=xz.x-row.x;
   if(abs(off)>8.)off=sign(off)*(8.+4.*tanh((abs(off)-8.)*.25));
   return row.y+row.z*off;
 }
`;
    function powderFlow(T2, roadX2, halfWidth) {
      let state = 34815721;
      const rand = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
      const range = (a, b) => a + (b - a) * rand();
      const initial = [], transport = [], shape = [], mixing = [];
      const spans = [];
      for (let s = endless ? 0 : -104; s < (endless ? 1024 : worldEnd); s += range(3.95, 6.8)) {
        if (!spans.length || s - spans.at(-1).lo >= 48) spans.push({ lo: s, start: initial.length / 4 });
        spans.at(-1).hi = s;
        const supply = range(0.68, 1.43), side = rand() < 0.8 ? 1 : -1;
        const sourceX = side * (rand() < 0.61 ? range(-halfWidth - 0.1, -halfWidth + 0.7) : range(-halfWidth + 0.8, 0.25));
        const along = range(5.5, 9.8), cross = side * range(1.65, 4.32);
        const length = range(1.78, 2.52), phase = range(0, length), turn = range(-0.65, 0.65);
        const tracks = Math.floor(range(3, 6));
        for (let j = 0; j < tracks; j++) {
          const dx = 0.32 * (j - (tracks - 1) * 0.5), ds = range(-0.79, 0.79);
          const speed = along * range(0.8, 1.13), vx = cross * range(0.81, 1.21);
          const delay = range(-0.52, 0.52), spin = range(0, 6.28), peak = range(0.157, 0.456);
          for (let i = 0; i < 55; i++) {
            const birth = (i + rand()) / 55;
            const jet = 0.019 + 0.981 * (0.5 + 0.5 * cos(birth * PI * 4 + spin)) ** 3.8;
            initial.push(sourceX + dx + range(-0.05, 0.05), s + ds + range(-0.14, 0.14), length, phase + delay + birth * length);
            transport.push(vx * range(0.966, 1.035), speed * range(0.972, 1.028), turn + range(-0.08, 0.08), spin + range(-0.38, 0.38));
            const size = range(0.65, 1.26);
            shape.push(size * range(0.102, 0.202), size * range(0.56, 1.14), peak * range(0.54, 1.3), range(0.66, 1.6) * jet * supply);
            mixing.push(range(0, 6.28), range(0.7, 1.42), range(-0.12, 0.12), rand());
          }
        }
      }
      const centreline = { value: snowProfileMap(T2, roadX2) };
      const widening = { value: 0 }, wideCentre = { value: 0 }, halfSpan = { value: 0 };
      function setWidth(s) {
        const segment = rally.sector(s);
        const run = segment.straight || rally.sector(s + 84).straight;
        widening.value = run?.shift || 0;
        if (run) {
          wideCentre.value = run.centre;
          halfSpan.value = run.span;
        }
      }
      const windCentre = { value: 0 };
      const target = trackRT(new T2.WebGLRenderTarget(480, 1280, {
        depthBuffer: false,
        stencilBuffer: false,
        type: T2.HalfFloatType,
        minFilter: T2.LinearFilter,
        magFilter: T2.LinearFilter
      }));
      target.texture.name = "Suspended powder, densities at 4, 14, 27 and 43 cm";
      const stage = new T2.Scene(), eye = new T2.OrthographicCamera(-1, 1, 1, -1, 0, 2);
      const origin = { value: 0 }, time = { value: 0 };
      const mat = new T2.ShaderMaterial({
        uniforms: { windOrigin: origin, windTime: time, windCentre, centreline, widening, wideCentre, halfSpan },
        transparent: true,
        blending: T2.CustomBlending,
        blendEquation: T2.AddEquation,
        blendSrc: T2.OneFactor,
        blendDst: T2.OneFactor,
        depthTest: false,
        depthWrite: false,
        vertexShader: `
   uniform float windTime,windOrigin,windCentre,widening,wideCentre,halfSpan;
   ${snowTerrainGLSL}
   attribute vec4 initial,transport,shape,mixing;
   varying vec2 offset;
   varying vec4 layers;
   void main(){
     float tau=mod(windTime+initial.w,initial.z);
     float phase=tau/initial.z;
     float eddy=transport.w;
     float life=smoothstep(.00,.155,phase)*(1.-smoothstep(.59,1.,phase));
     // Parcels pick up speed off the bank, spiral, then spread and settle.
     float age=tau-.18*(1.-exp(-tau*5.56));
     float wave=2.66*tau+eddy+.28*sin(1.5*windTime+initial.y*.17);
     float wind=age*(1.+.065*sin(.85*windTime+.22*initial.y));
     float x=initial.x+transport.x*wind+transport.z*age*age*.58
           +.33*(sin(wave)-sin(eddy))+.087*sin(mixing.x+6.*tau)*life;
     float src=initial.y;
     ${endless ? "src+=1024.*floor((windOrigin-src+512.)/1024.);" : ""}
     float s=src+transport.y*wind+.42*(cos(wave*.74)-cos(eddy*.74));
     float extra=0.;
     if(widening!=0.){
       float delta=s-wideCentre;
       float w=clamp((halfSpan-abs(delta)-(delta<0.?26.:8.))/48.,0.,1.);
       extra=widening*w*w*w*(10.+w*(6.*w-15.));
       x*=1.+extra/4.86;
     }
     if(s<windOrigin-1.8||s>windOrigin+81.8||abs(x)>${(halfWidth + 0.42).toFixed(2)}+extra||life<.0005){
       gl_Position=vec4(3.,3.,1.,1.);layers=vec4(0.);offset=vec2(0.);return;
     }
     float lift=shape.z*sin(3.14159265*phase)*(.77+.27*cos(wave*1.41));
     float h=.025+lift+.043*life*sin(5.7*tau+mixing.x);
     // A shallow vertical gust catches the faster particles. Older snow
     // loses speed to neighbouring air and its edges diffuse.
     vec4 row=snowPath(s);
     vec2 tangent=normalize(vec2(transport.x+1.1*cos(wave)+transport.z*age+
               transport.y*row.w+mixing.z,transport.y));
     vec2 normal=vec2(-tangent.y,tangent.x);
     float stretch=.72+.68*phase;
     vec2 pos=vec2(row.x+x,s)+tangent*position.x*shape.y*stretch+
                                      normal*position.y*shape.x*(.78+1.20*phase);
     offset=position.xy;
     float spread=(.062+.057*phase)*mixing.y;
     vec4 delta=(vec4(.04,.14,.27,.43)-h)/spread;
     float feed=life*shape.w*(1.-smoothstep(${(halfWidth - 0.41).toFixed(2)},${(halfWidth + 0.27).toFixed(2)},abs(x)-extra));
     layers=1.94*feed*exp(-delta*delta)/(1.+.82*phase);
     gl_Position=vec4((pos.x-windCentre)/27.2,(pos.y-windOrigin)*.025-1.,0.,1.);
   }`,
        fragmentShader: `
    varying vec4 layers;
    varying vec2 offset;
    void main(){
     float r=dot(offset,offset);
     float q=max(0.,1.-r);
     gl_FragColor=layers*(q*q*q);
    }`
      });
      const plane = new T2.PlaneGeometry(2, 2);
      for (let i = 0; i < spans.length; i++) {
        const span = spans[i], finish = spans[i + 1]?.start ?? initial.length / 4;
        const g = new T2.InstancedBufferGeometry().copy(plane);
        for (const [name, values] of Object.entries({ initial, transport, shape, mixing }))
          g.setAttribute(name, new T2.InstancedBufferAttribute(new Float32Array(values.slice(span.start * 4, finish * 4)), 4));
        g.instanceCount = finish - span.start;
        const mesh = new T2.Mesh(g, mat);
        mesh.frustumCulled = false;
        stage.add(mesh);
        span.mesh = mesh;
      }
      plane.dispose();
      return {
        maps: { powderGrid: { value: target.texture }, windOrigin: origin, windCentre, centreline },
        update(renderer2, s, t) {
          if (endless) setWidth(s);
          origin.value = Math.floor(s * 16) * 0.0625 - 20;
          time.value = t;
          const pixel = 54.4 / 480;
          windCentre.value = Math.round(roadX2(origin.value + 40) / pixel) * pixel;
          for (const span of spans) {
            const offset = endless ? 1024 * Math.round((origin.value - span.lo) / 1024) : 0;
            span.mesh.visible = span.hi + offset > origin.value - 40 && span.lo + offset < origin.value + 86;
          }
          renderer2.setRenderTarget(target);
          renderer2.render(stage, eye);
        }
      };
    }
    const layerDensity = `
 uniform sampler2D powderGrid;
 uniform float windOrigin,windCentre;
 varying vec3 driftSection;
 float driftHeight(float t){
   return driftSection.x+t*(driftSection.y+t*driftSection.z);
 }
 float suspension(vec2 xz,float height){
   vec4 layer=texture2D(powderGrid,vec2(.5+(xz.x-windCentre)/54.4,(-xz.y-windOrigin)/80.));
   vec4 h=(height-vec4(.04,.14,.27,.43))/vec4(.077,.086,.102,.115);
   return dot(layer,exp2(-1.29*h*h));
 }
`;
    const driftingShadow = `
 ${layerDensity}
 ${snowTerrainGLSL}
 varying float beamTransmission;
 uniform vec3 car,aim;
 float underWind(vec3 p,float across){
   vec3 path=car-p;float d=length(path);
   driftSection=vec3(1.,0.,0.);
   if(d>66.||abs(across)>22.)return 1.;
   // Fit the height above the banked road over the first 22 m towards
   // the eye. The fragment loop reuses this curve for all twelve samples.
   vec3 delta=cameraPosition-p;
   float fraction=min(1.,22./max(.001,length(delta)));
   vec3 v=delta*fraction;
   float a=p.y-snowBase(p.xz);
   float b=p.y+.5*v.y-snowBase(p.xz+.5*v.xz);
   float c=p.y+v.y-snowBase(p.xz+v.xz);
   float bend=2.*(a-2.*b+c);
   driftSection=vec3(a,c-a-bend,bend);
   if(abs(across)>6.75||d>52.||dot(-path,aim)<2.||a>.59)return 1.;
   // Headlamps sit below the driver's eye. Sample their ray at the
   // corresponding distances along the same local terrain profile.
   float dy=car.y-cameraPosition.y;
   float shade=suspension(mix(p.xz,car.xz,.095),driftHeight(.095/fraction)+.095*dy)
        +.87*suspension(mix(p.xz,car.xz,.26),driftHeight(.26/fraction)+.26*dy)
        +.53*suspension(mix(p.xz,car.xz,.41),driftHeight(.41/fraction)+.41*dy);
   return exp(-.47*shade*smoothstep(3.5,7.,d));
 }
`;
    const groundWind = `
 ${layerDensity}
 vec3 driftOverRoad(vec3 surface,vec3 end){
   vec3 ray=end-cameraPosition;
   float dist=length(ray);ray/=max(.001,dist);
   // Outside the fade the twelve density samples have no effect.
   if(driftSection.x>.62||dist>=56.||dist<=3.6||end.z+windOrigin>=-1.)return surface;
   float reach=min(22.,dist);
   float rise=driftSection.y+min(0.,driftSection.z);
   float span=min(dist-.7,reach*min(1.,(.65-driftSection.x)/max(.001,rise)));
   float mass=0.,moment=0.;
   const int samples=12;
   float stepSize=span/float(samples);
   for(int j=0;j<samples;j++){
     float u=(float(j)+.5)*stepSize;
     vec3 at=end-u*ray;
     float dm=suspension(at.xz,driftHeight(u/reach))*stepSize;
     moment+=dm*u;mass+=dm;
   }
   if(mass<.002)return surface;
   vec3 p=end-ray*(moment/mass);
   float fade=(1.-smoothstep(38.,56.,dist))*smoothstep(3.6,6.,dist)*(1.-smoothstep(-9.,-1.,end.z+windOrigin));
   // In-scatter comes exclusively from the same headlight and the same
   // shadowed lamp spectra as the road. Bound the total opacity of a gust.
   float opacity=.56*(1.-exp(-mass*1.35))*fade;
   vec3 direct=winterIncident(p,vec3(0.,1.,0.),1.,1.);
   return mix(surface,direct,opacity);
 }
`;
    function buildRoad(THREE, scene, roadX2, lightUniforms2, widening = outerWidening) {
      const halfWidth = 4.86;
      const streaming = typeof endless !== "undefined" && endless;
      const start = -136, steps = 7, rows = streaming ? 0 : (worldEnd - start) * steps + 1;
      let state = 2135587861;
      if (streaming) state = state ^ rallySeed || 1487657745;
      function random() {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 4294967296;
      }
      const lattice = new Float32Array(65536);
      for (let i = 0; i < 65536; i++) lattice[i] = random() * 2 - 1;
      function noise(x, z, mask = 255) {
        const ix = Math.floor(x), iz = Math.floor(z);
        let u2 = x - ix, v = z - iz;
        u2 = u2 * u2 * (3 - 2 * u2);
        v = v * v * (3 - 2 * v);
        const a = ix & mask, b = ix + 1 & mask, c = (iz & mask) << 8, d = (iz + 1 & mask) << 8;
        return (lattice[a + c] * (1 - u2) + lattice[b + c] * u2) * (1 - v) + (lattice[a + d] * (1 - u2) + lattice[b + d] * u2) * v;
      }
      const clamp2 = (x) => Math.max(0, Math.min(1, x));
      function ramp(a, b, x) {
        const t = clamp2((x - a) / (b - a));
        return t * t * (3 - 2 * t);
      }
      function bell2(x) {
        return Math.exp(-x * x);
      }
      function snowTexture() {
        const n = 512, max2 = n - 1, h2 = new Float32Array(n * n), bytes = new Uint8Array(n * n * 4);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const k = j * n + i;
          const lo = noise(i / 32 + 7, j / 32 + 4, 15), m = noise(i / 8 + 20, j / 8 + 12, 63);
          const hi = noise(i / 4, j / 4, 127), dust = noise(i / 2 + 77, j / 2 + 55, 255);
          h2[k] = lo * 0.34 + m * 0.26 + hi * 0.14 + dust * 0.1 + (random() - 0.5) * 0.12;
          bytes[k * 4 + 2] = Math.round(255 * clamp2(0.5 + h2[k] * 0.83));
          bytes[k * 4 + 3] = Math.floor(random() * 256);
        }
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const k = (j * n + i) * 4;
          bytes[k] = Math.round(255 * clamp2(0.5 + (h2[j * n + (i - 1 & max2)] - h2[j * n + (i + 1 & max2)]) * 1.15));
          bytes[k + 1] = Math.round(255 * clamp2(0.5 + (h2[(j - 1 & max2) * n + i] - h2[(j + 1 & max2) * n + i]) * 1.15));
        }
        const tex = new THREE.DataTexture(bytes, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.name = "Snow | granular slope and crystal density";
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        return tex;
      }
      const xs = [0];
      for (let i = 1; i <= 35; i++) xs.push(i * 0.125);
      for (let i = 1; i <= 26; i++) xs.push(4.375 + i * 0.08);
      xs.push(6.53, 6.61, 6.72, 6.83, 6.91, 6.99, 7.07, 7.15, 7.25, 7.35, 7.45, 7.55, 7.65, 7.78, 7.92, 8.06, 8.2, 8.35, 8.5, 8.65, 8.8, 9.5, 10.3, 11.3, 12.5, 14, 16, 19, 23, 28, 34, 41, 49, 57, 65);
      xs.unshift(...xs.slice(1).reverse().map((x) => -x));
      const cols = xs.length, count = cols * rows;
      const xyz = new Float32Array(count * 3), normal = new Int16Array(count * 3);
      const relief = new Float32Array(count), reach = xs.map((x) => bankReach(x));
      const profileRows = Math.ceil(rows / 256);
      const profile = new Float32Array(profileRows * 512 * 4);
      const span = 48 * steps, stride = 6 * (cols - 1);
      const clipPoint = new THREE.Vector3(), extent = { lo: 0, hi: 0 };
      function rangeForView(s, camera) {
        extent.lo = s - 121;
        extent.hi = s + 121;
        if (!camera) return extent;
        camera.updateMatrixWorld(true);
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < 8; i++) {
          const z = -clipPoint.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1).unproject(camera).z;
          lo = Math.min(lo, z);
          hi = Math.max(hi, z);
        }
        extent.lo = Math.max(extent.lo, lo - 0.6);
        extent.hi = Math.min(extent.hi, hi + 0.6);
        return extent;
      }
      const jump = 3, tail = streaming ? 0 : (rows - 1) % span;
      const tailBase = span + span / jump;
      const rearWindOff = { value: false }, rearJump = 6, mid = (cols - 1) / 2;
      const rearCols = [];
      for (let i = 0; i < cols; i++) {
        const d = Math.abs(i - mid);
        if (d === mid || d % (d >= 28 && d <= 80 ? 2 : 4) === 0) rearCols.push(i);
      }
      const rearStride = 6 * (rearCols.length - 1);
      const rearBase = (tailBase + Math.ceil(tail / jump)) * stride;
      const rearTail = rearBase + span / rearJump * rearStride;
      const index = new Uint16Array(rearTail + Math.ceil(tail / rearJump) * rearStride);
      const across = new Float32Array((span + 1) * cols);
      for (let j = 0; j <= span; j++) across.set(xs, j * cols);
      function strips(base, end, step) {
        for (let j = 0; j < end; j += step) {
          const next = Math.min(j + step, end) * cols;
          let q = (base + j / step) * stride;
          for (let i = 0; i < cols - 1; i++) {
            const p = j * cols + i, r = next + i;
            index[q++] = p;
            index[q++] = p + 1;
            index[q++] = r + 1;
            index[q++] = p;
            index[q++] = r + 1;
            index[q++] = r;
          }
        }
      }
      strips(0, span, 1);
      strips(span, span, jump);
      if (tail) strips(tailBase, tail, jump);
      function rearStrips(base, end) {
        let q = base;
        for (let row = 0; row < end; row += rearJump) {
          const a = row * cols, b = Math.min(end, row + rearJump) * cols;
          for (let j = 1; j < rearCols.length; j++) {
            const l = rearCols[j - 1], r = rearCols[j];
            index[q++] = a + l;
            index[q++] = a + r;
            index[q++] = b + r;
            index[q++] = a + l;
            index[q++] = b + r;
            index[q++] = b + l;
          }
        }
      }
      rearStrips(rearBase, span);
      if (tail) rearStrips(rearTail, tail);
      function selectRoadView(camera) {
        rearWindOff.value = !!(detail.rearGrid && detail.mirror && camera && lightUniforms2.fogLimit.value < 50);
      }
      function drawRows(geometry, a, b, length) {
        if (rearWindOff.value) {
          const first2 = Math.floor(a / rearJump), last2 = Math.ceil(b / rearJump);
          geometry.setDrawRange((length === span ? rearBase : rearTail) + first2 * rearStride, (last2 - first2) * rearStride);
          return;
        }
        if (!detail.road) {
          geometry.setDrawRange(a * stride, (b - a) * stride);
          return;
        }
        const first = Math.floor(a / jump), last = Math.ceil(b / jump);
        geometry.setDrawRange(((length === span ? span : tailBase) + first) * stride, (last - first) * stride);
      }
      function writeRow(j, s, xyz2, relief2, profile2) {
        const x0 = roadX2(s), h0 = 0.011 * noise(s * 0.52, 6) + 0.012 * noise(s * 0.18, 12);
        const level = roadElevation(s), tilt2 = roadTilt(s);
        const a = 0.21 * Math.sin(0.126 * s + 0.7) + 0.34 * noise(s * 0.042, 13) + 0.061 * noise(s * 0.17, 55);
        const b = -1.7 + 0.48 * noise(s * 0.047, 2) + 0.23 * Math.cos(0.184 * s);
        const c = 1.59 + 0.47 * noise(s * 0.038, 18) - 0.22 * Math.sin(0.107 * s);
        const line = 0.68 + 0.23 * noise(45, s * 0.32) + 0.09 * noise(46, s * 1.7);
        const spread = 0.085 * noise(s * 0.34, 23);
        const baseRow = j * 8;
        profile2[baseRow] = a;
        profile2[baseRow + 1] = b;
        profile2[baseRow + 2] = c;
        profile2[baseRow + 3] = line;
        for (let side = -1; side <= 1; side += 2) {
          const offset = side < 0 ? 33 : 77;
          const z = s + offset;
          const edge = halfWidth + 0.17 * noise(s * 0.126, offset) + 0.1 * noise(s * 0.61, offset) + 0.053 * noise(s * 2.7, offset) + widening(s, side);
          profile2[baseRow + (side > 0 ? 5 : 4)] = edge;
          profile2[baseRow + (side > 0 ? 7 : 6)] = gladeWidth(s, side);
          const high = 0.44 + 0.1 * noise(s * 0.22, offset - 6) + 0.062 * noise(s * 1.6, offset + 4);
          const crest = 0.975 + 0.125 * noise(s * 0.51, offset + 11);
          const low = side === -1 ? 0 : cols - 1 >> 1, end = side === -1 ? cols - 1 >> 1 : cols;
          for (let i = low; i < end; i++) {
            const id = j * cols + i, x = xs[i], r = Math.abs(x), wx = x0 + x;
            const d = r - edge;
            const t0 = Math.abs(x - a) - 0.783, t1 = Math.abs(x - b) - 0.803, t2 = Math.abs(x - c) - 0.764;
            let y;
            const foot = ramp(-0.43, 0.22, d);
            if (d <= 0.25) {
              const field = noise(x * 1.5, s * 0.66), powder = noise(x * 5, s * 2.93);
              const base = h0 + 0.012 * field + 6e-3 * powder + 0.011 * noise(x * 5.4, s * 0.39);
              const ruts = bell2(t0 / (0.181 + spread * 0.42)) * line + 0.57 * bell2(t1 / 0.215) + 0.5 * bell2(t2 / 0.221);
              const edgeFill = 0.05 * foot * (0.72 + 0.35 * field + 0.35 * powder);
              y = base - 0.054 * ruts + 9e-3 * bell2((Math.abs(t0) - 0.245) / 0.065) + edgeFill;
              y += (h0 + 0.033 - y) * ramp(-0.04, 0.25, d);
            } else y = h0 + 0.033;
            const contact = ramp(0.015, 0.72, d) * (1 - ramp(0.94, 1.55, d));
            if (d > -0.18) {
              const underwood = 0.56 + (0.08 + 0.27 * ramp(6.6, 26, r)) * noise(wx * 0.16, s * 0.154) + 0.106 * noise(wx * 0.47, s * 0.54) + 0.047 * noise(wx * 1.25, s * 1.35);
              const n1 = noise(r * 3.1, z * 1.72), n2 = noise(r * 7.7, z * 4.68);
              const rib = noise(s * 3.43 + side * r * 1.13, offset + 9);
              const wall = ramp(-0.04, crest, d + contact * (0.056 * n1 + 0.026 * n2 + 0.04 * rib));
              const lip = high * wall + contact * (0.061 * n1 + 0.032 * n2 + 0.047 * rib) + 0.037 * noise(r * 3.1, s * 2.4) * ramp(0.42, 1.2, d);
              y = y * (1 - wall) + lip;
              y += (underwood - y) * ramp(crest, 2.13, d);
              if (r > 10) y += ramp(10, 65, r) * (0.56 + 1.3 * noise(wx * 0.042, s * 0.039));
            }
            relief2[id] = y;
            xyz2[id * 3] = wx;
            xyz2[id * 3 + 1] = level + tilt2 * reach[i] + y;
            xyz2[id * 3 + 2] = -s;
          }
        }
        return x0;
      }
      for (let j = 0; j < rows; j++) writeRow(j, start + j / steps, xyz, relief, profile);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const k = 3 * (j * cols + i), l = i ? k - 3 : k, r = i + 1 < cols ? k + 3 : k;
        const u2 = j ? k - cols * 3 : k, v = j + 1 < rows ? k + cols * 3 : k;
        const dx = (xyz[r + 1] - xyz[l + 1]) / (xyz[r] - xyz[l]);
        const ds = (xyz[v + 1] - xyz[u2 + 1] - dx * (xyz[v] - xyz[u2])) / (xyz[u2 + 2] - xyz[v + 2]);
        const inv = 32767 / Math.sqrt(1 + dx * dx + ds * ds);
        normal[k] = Math.round(-dx * inv);
        normal[k + 1] = Math.round(inv);
        normal[k + 2] = Math.round(ds * inv);
      }
      const profileTex = streaming ? null : new THREE.DataTexture(profile, 512, profileRows, THREE.RGBAFormat, THREE.FloatType);
      if (profileTex) profileTex.needsUpdate = true;
      if (!streaming) state = 3061046;
      const wind = powderFlow(THREE, roadX2, halfWidth);
      const uniforms = Object.assign({}, lightUniforms2, wind.maps, { rearWindOff, snowGrain: { value: snowTexture() }, roadProfile: { value: profileTex } });
      const outerSteps = 10, outerCols = 2 * (outerSteps + 1);
      const vertexShader = LANTERN_VERTEX + `
    varying vec3 vSnowPosition, vSnowNormal;
    varying vec4 vRoadData;
    varying vec2 vWear;
    varying float vGlade;
    ${driftingShadow}
    attribute float roadData;
#ifdef WAVE_HORIZON
    varying vec3 rimPoint;
#endif
    uniform bool rearWindOff;
    uniform highp sampler2D roadProfile;
    void main() {
      vec4 p=vec4(position,1.);
      vSnowNormal=normal;
      int row=${streaming ? "gl_VertexID/" + cols + "+1" : "int((-p.z+" + (-start).toFixed(1) + ")*" + steps.toFixed(1) + "+.5)"};
#ifdef WAVE_HORIZON
      // Extend the terminal snow sample, retaining the original seam.
      row=gl_VertexID/${outerCols}+1;
      float amount=smoothstep(0.,.042,lanternArc.w);
      float outward=amount*float(gl_VertexID%${outerSteps + 1})*7.6;
      p.x+=sign(roadData)*outward;
#endif
      ivec2 texel=ivec2(2*(row%256),row/256);
      vec4 tracks=texelFetch(roadProfile,texel,0);
      vec4 verges=texelFetch(roadProfile,texel+ivec2(1,0),0);
      vGlade=roadData<0.?verges.z:verges.w;
      float edge=roadData<0.?verges.x:verges.y;
      vRoadData=vec4(roadData,abs(roadData)-edge,tracks.xy);
#ifdef WAVE_HORIZON
      vRoadData.xy+=vec2(sign(roadData),1.)*outward;
      vGlade+=outward;
#endif
      vWear=tracks.zw;
      vSnowPosition=p.xyz;
      if(rearWindOff){
        driftSection=vec3(1.,0.,0.);
        beamTransmission=1.;
      }else beamTransmission=underWind(p.xyz,vRoadData.x);
      gl_Position=projectionMatrix * viewMatrix * p;
#ifdef LANTERN_CURVE
          ${lastLantern ? "if(lanternArc.w>0. && -p.z>lanternArc.x)gl_Position=projectionMatrix * viewMatrix * vec4(lanternProject(p.xyz),p.w);" : ""}
#endif
#ifdef WAVE_HORIZON
      // The bowl begins beyond the last ordinary column. Its slope is
      // zero at the join and the far side dissolves into the sky dome.
      rimPoint=lanternProject(p.xyz);
      rimPoint.y+=amount*.030*outward*outward/(1.+.017*outward);
      gl_Position=projectionMatrix*viewMatrix*vec4(rimPoint,1.);
#endif
    }`;
      const fragmentShader = `
    ${lastLantern ? "uniform vec4 lanternArc;" : ""}
#ifdef WAVE_HORIZON
    varying vec3 rimPoint;
#endif
    uniform sampler2D snowGrain;
    varying vec3 vSnowPosition, vSnowNormal;
    varying vec4 vRoadData;
    varying vec2 vWear;
    varying float vGlade;
    varying float beamTransmission;
    ${WORLD_LIGHT}
    ${groundWind}
    float snowBand(float d,float w,float feather) {
      return 1.-smoothstep(w-feather,w+feather,abs(d));
    }
    void main(){
      vec3 P=vSnowPosition;
      vec3 N=normalize(vSnowNormal);
      // Tiny shared rear capture. Keep the actual banks, tyre tracks,
      // lit snow and silhouettes. Skip frost sparkle and the blowing powder.
      if(fogLimit<50.){
        float rut=1.-smoothstep(.10,.34,abs(abs(vRoadData.x-vRoadData.z)-.783));
        vec3 base=vec3(.82,.84,.86)*(1.-.18*rut)*(1.-.6*smoothstep(1.,6.,vRoadData.y-vGlade));
        vec3 lit=winterLight(P,N)*base;
        gl_FragColor=vec4(winterFog(lit,P),1.);
        #include <colorspace_fragment>
        return;
      }
      vec2 uv=vec2(vRoadData.x,-P.z);
      float shoulder=vRoadData.y;
      float bank=smoothstep(-.28,.36,shoulder);
      float foot=1.-smoothstep(.0,.91,abs(shoulder-.29));
      float forest=smoothstep(1.22,5.1,shoulder-vGlade);
      vec2 worldUV=P.xz+vec2(.36,-.5)*P.y;
      vec4 crust=texture2D(snowGrain,worldUV*.1421)-.5;
      vec4 fine=texture2D(snowGrain,worldUV*.654)-.5;
      vec4 lumps=texture2D(snowGrain,worldUV*.0347)-.5;
      vec4 scuff=texture2D(snowGrain,uv*vec2(.42,.027))-.5;
      vec4 scrape=texture2D(snowGrain,vec2(uv.x+.14*lumps.b,uv.y)*vec2(.137,.0083))-.5;
      float distortion=crust.b*.073+fine.b*.031+lumps.b*.075;
      float x=uv.x+distortion;
      float car1=abs(x-vRoadData.z)-.783;
      float car2=abs(x-vRoadData.w)-.803;
      float car3=abs(x-vWear.x)-.764;
      float fade=1.-bank;
      float granular=crust.b*.5+scuff.b*.46+fine.a*.14;
      float ws=max(.001,fwidth(car1));
      float rw=.135+granular*.123;
      float rut=snowBand(car1,rw,.054+ws);
      float tire2=snowBand(car2,.139,.068+ws);
      float tire3=snowBand(car3,.156,.085+ws);
      float trench=snowBand(car1,.30,.191+ws);
      float oldRuts=tire2*(.72+crust.b)+tire3*(.64+lumps.b*.75);
      float pressure=clamp((rut*vWear.y+.29*trench+.74*oldRuts)*fade,0.,1.);
      float fray=snowBand(abs(car1)-.183,.022,.018+ws)*fade;
      float slush=smoothstep(.03,.31,granular+.047)*(.56+crust.a*.7);
      float treadPhase=uv.y*8.15+abs(car1)*5.75+scuff.b*.63;
      float tread=(1.-smoothstep(.14,.34,abs(fract(treadPhase)-.5)))
                  *(1.-smoothstep(.22,.62,fwidth(treadPhase)));
      float grating=pressure*scuff.b*.26+fade*(scuff.b*.201+scrape.b*.185);
      float dirty=pressure*(.26+granular*.35+lumps.b*.39+slush*.20+.07*tread)
                 +.092*fray+grating+.094*fade;
      dirty+=fade*(.12*crust.b+.067*fine.a+.086*lumps.b);
      vec3 base=vec3(.82,.84,.86)*mix(vec3(1.),vec3(.47,.409,.362),clamp(dirty*1.57,0.,1.));
      float woodsAO=forest*(.19+.23*lumps.b+.075*crust.b);
      float groundAO=foot*(.13+.21*crust.b-.12*scuff.b);
      float powderTone=1.+(.072+.094*bank)*crust.b+.15*lumps.b+.085*fine.b;
      float slopeAO=1.-.33*clamp(1.-N.y,0.,1.);
      base*=powderTone*slopeAO*(1.-woodsAO-groundAO);
      vec2 roughness=(.088+.23*foot+.043*forest)*crust.rg+
                     (.082+.093*foot)*fine.rg+.085*lumps.rg;
      roughness.x+=fade*scuff.r*(.085+.15*pressure);
      // The grid widens past the bank. Reduce the influence of long,
      // thin triangles on grazing headlights without changing tyre contact.
      float crest=smoothstep(.59,1.31,shoulder);
      float verge=smoothstep(-.36,.1,shoulder);
      vec3 broad=normalize(vec3(-sign(vRoadData.x)*.50*(1.-crest),1.,0.));
      vec3 slope=mix(N,broad,verge*mix(.79,.90,crest));
      roughness*=1.-.56*verge;
      vec3 normalSnow=normalize(slope+vec3(roughness.x,0.,roughness.y));
      float scatter=.24*verge*(1.-smoothstep(1.3,3.8,shoulder));
      vec3 lit=winterIncident(P,normalSnow,beamTransmission,scatter)*base;
      float openSnow=smoothstep(2.,21.,vGlade)*smoothstep(.4,5.,shoulder)*(1.-.88*forest);
      lit+=base*(vec3(.014,.020,.030)+ambientSky*2.1)*openSnow*max(normalSnow.y,0.);
      // Smooth ice in ruts only catches a lamp at grazing incidence.
      vec3 eye=normalize(cameraPosition-P);
      float shine=0.;
      for(int i=0;i<6;i++) {
        vec3 l=lamps[i].xyz-P;
        float len2=max(dot(l,l),.01);
        if(len2>=1250.)continue;
        vec3 h=normalize(eye+l*inversesqrt(len2));
        float angle=max(dot(normalSnow,h),0.);
        shine+=pow(angle,62.)*min(1.,132./len2)*(1.-smoothstep(230.,1250.,len2));
      }
      float micro=smoothstep(.32,.498,fine.a)*smoothstep(.10,.36,crust.b);
      float iceShine=(.042+(.28+.62*weatherIceGloss)*pressure+.12*weatherIceGloss*fade)*shine;
      vec3 headDir=normalize(car-P+vec3(0.,0.28,0.));
      float rutGlint=pow(max(1e-4,dot(normalSnow,normalize(eye+headDir))),48.)*weatherIceGloss*(.18+.82*pressure)*fade;
      lit*=1.+iceShine+micro*.33;
      lit+=weatherBeamTint*rutGlint*.42;
      ${lastLantern ? `      if(lanternArc.w>0.){
        float arc=clamp(-P.z-lanternArc.x,0.,lanternArc.z)*lanternArc.w;
        float sky=sin(arc);
        float lane=1.-smoothstep(-.4,.65,shoulder);
        float bendLight=sky*(.18+.82*sky);
        lit+=base*vec3(.132,.162,.204)*bendLight*(.34+.66*lane);
      }` : ""}
      lit=driftOverRoad(lit,P);
#ifdef WAVE_HORIZON
      float outer=smoothstep(65.,94.,abs(vRoadData.x));
      vec3 fogPoint=mix(P,rimPoint,outer);
      vec3 dome=cameraPosition+normalize(rimPoint-cameraPosition)*112.;
      vec3 haze=winterFog(vec3(0.),dome);
      lit+=base*vec3(.034,.042,.057)*outer;
      gl_FragColor=vec4(mix(winterFog(lit,fogPoint),haze,smoothstep(91.,126.,abs(vRoadData.x))),1.);
#else
      gl_FragColor=vec4(winterFog(lit,P),1.);
#endif
      #include <colorspace_fragment>
    }`;
      const materialName = "Powder, ice and wheel ruts";
      const indexAttr = new THREE.BufferAttribute(index, 1), acrossAttr = new THREE.BufferAttribute(across, 1);
      if (streaming) return streamRoad();
      const mat = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader });
      mat.name = materialName;
      const sections = [];
      for (let first = 0; first < rows - 1; first += span) {
        const last = Math.min(rows - 1, first + span);
        const lo = first * cols * 3, hi = (last + 1) * cols * 3;
        const geom = new THREE.BufferGeometry();
        geom.setIndex(indexAttr);
        geom.setAttribute("position", new THREE.BufferAttribute(xyz.subarray(lo, hi), 3));
        geom.setAttribute("normal", new THREE.BufferAttribute(normal.subarray(lo, hi), 3, true));
        geom.setAttribute("roadData", acrossAttr);
        const surface = new THREE.Mesh(geom, mat);
        surface.name = "Winter road \u2022 snow banks and forest floor";
        surface.frustumCulled = false;
        scene.add(surface);
        sections.push({ first, last, surface });
      }
      function updateRoad(t, s, camera) {
        if (!Number.isFinite(s)) return;
        selectRoadView(camera);
        const { lo, hi } = rangeForView(s, camera);
        const from = Math.max(0, Math.floor((lo - start) * steps));
        const to = Math.min(rows - 1, Math.ceil((hi - start) * steps));
        for (const { first, last, surface } of sections) {
          const a = Math.max(first, from), b = Math.min(last, to);
          surface.visible = a < b;
          if (a < b) drawRows(surface.geometry, a - first, b - first, last - first);
        }
      }
      updateRoad(0, 0);
      updateRoad.wind = wind.update;
      updateRoad.surface = (s, x) => {
        const f = Math.max(0, Math.min(rows - 1, (s - start) * steps)), j = Math.min(rows - 2, Math.floor(f));
        return sample(j, f - j, x, xyz, relief, profile);
      };
      function sample(j, v, x, xyz2, relief2, profile2) {
        let lo = 0, hi = cols - 1;
        while (hi - lo > 1) {
          const mid2 = lo + hi >> 1;
          if (xs[mid2] <= x) lo = mid2;
          else hi = mid2;
        }
        const p = clamp2((x - xs[lo]) / (xs[hi] - xs[lo]));
        const i = j * cols + lo, k = i + cols;
        const h0 = relief2[i] + p * (relief2[i + 1] - relief2[i]), h1 = relief2[k] + p * (relief2[k + 1] - relief2[k]);
        const a0 = i * 3 + 1, a1 = k * 3 + 1;
        const y0 = xyz2[a0] + p * (xyz2[a0 + 3] - xyz2[a0]), y1 = xyz2[a1] + p * (xyz2[a1 + 3] - xyz2[a1]);
        const n = 8 * j, e = n + (x >= 0 ? 5 : 4), edge = profile2[e] + v * (profile2[e + 8] - profile2[e]);
        const a = profile2[n] + v * (profile2[n + 8] - profile2[n]);
        const b = profile2[n + 1] + v * (profile2[n + 9] - profile2[n + 1]);
        const d = profile2[n + 2] + v * (profile2[n + 10] - profile2[n + 2]);
        const rut = bell2((Math.abs(x - a) - 0.783) / 0.18) + 0.57 * bell2((Math.abs(x - b) - 0.803) / 0.215) + 0.5 * bell2((Math.abs(x - d) - 0.764) / 0.221);
        return { height: h0 + v * (h1 - h0), worldHeight: y0 + v * (y1 - y0), rut: Math.min(1, rut), edge };
      }
      return updateRoad;
      function streamRoad() {
        const radius = 6, outer = radius + 1, capacity = 2 * outer + 1, metres = span / steps;
        const lines = span + 3, verts = cols * lines, texRows = Math.ceil(lines / 256);
        const slots = Array.from({ length: capacity }, () => {
          const xyz2 = new Float32Array(verts * 3), normal2 = new Int16Array(verts * 3);
          const relief2 = new Float32Array(verts), axis = new Float64Array(lines);
          const profile2 = new Float32Array(texRows * 512 * 4);
          const tex = new THREE.DataTexture(profile2, 512, texRows, THREE.RGBAFormat, THREE.FloatType);
          const material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            uniforms: { ...uniforms, roadProfile: { value: tex } }
          });
          material.name = materialName;
          const g = new THREE.BufferGeometry();
          const pos = new THREE.BufferAttribute(xyz2.subarray(3 * cols, -3 * cols), 3).setUsage(THREE.DynamicDrawUsage);
          const norm = new THREE.BufferAttribute(normal2.subarray(3 * cols, -3 * cols), 3, true).setUsage(THREE.DynamicDrawUsage);
          g.setIndex(indexAttr);
          g.setAttribute("position", pos);
          g.setAttribute("normal", norm);
          g.setAttribute("roadData", acrossAttr);
          const surface = new THREE.Mesh(g, material);
          surface.name = "Winter road \u2022 snow banks and forest floor";
          surface.frustumCulled = false;
          surface.visible = false;
          scene.add(surface);
          return { id: null, row: 0, xyz: xyz2, normal: normal2, relief: relief2, profile: profile2, axis, tex, pos, norm, surface };
        });
        const slot = (id) => slots[(id % capacity + capacity) % capacity];
        function normals(tile, j) {
          const { xyz: xyz2, normal: normal2, axis } = tile;
          const dxCentre = axis[j + 1] - axis[j - 1], delta = cols * 3;
          for (let i = 0, k = j * delta; i < cols; i++, k += 3) {
            const l = i ? i - 1 : i, r = i + 1 < cols ? i + 1 : i;
            const dx = (xyz2[k + 3 * (r - i) + 1] - xyz2[k + 3 * (l - i) + 1]) / (xs[r] - xs[l]);
            const ds = (xyz2[k + delta + 1] - xyz2[k - delta + 1] - dx * dxCentre) * (0.5 * steps);
            const scale = 32767 / Math.sqrt(1 + dx * dx + ds * ds);
            normal2[k] = Math.round(-dx * scale);
            normal2[k + 1] = Math.round(scale);
            normal2[k + 2] = Math.round(ds * scale);
          }
        }
        function prepare(id, budget) {
          const t = slot(id);
          if (t.id !== id) {
            t.id = id;
            t.row = 0;
            t.surface.visible = false;
          }
          if (t.row === lines) return;
          const stop = Math.min(lines, t.row + budget);
          for (; t.row < stop; t.row++) {
            const j = t.row, key = id * span + j - 1;
            t.axis[j] = writeRow(j, key / steps, t.xyz, t.relief, t.profile);
            if (j >= 2) normals(t, j - 1);
          }
          if (t.row !== lines) return;
          t.pos.needsUpdate = t.norm.needsUpdate = t.tex.needsUpdate = true;
        }
        let centre = null;
        function ensure(s) {
          if (!Number.isFinite(s)) return;
          const id = Math.floor(s / metres), jump2 = centre === null || Math.abs(id - centre) > 1;
          if (id !== centre) {
            for (let i = id - radius; i <= id + radius; i++) prepare(i, lines);
            centre = id;
          }
          const budget = jump2 ? lines : 6;
          prepare(id - outer, budget);
          prepare(id + outer, budget);
        }
        const rimStride = 12 * outerSteps;
        let rimIndex = null;
        function updateRim(slot2, a, b) {
          if (!rimIndex) {
            const index2 = new Uint16Array((span + span / jump) * rimStride);
            let k = 0;
            for (const step of [1, jump]) for (let j = 0; j < span; j += step) for (let side = 0; side < 2; side++) for (let i = 0; i < outerSteps; i++) {
              const p = j * outerCols + side * (outerSteps + 1) + i, delta = step * outerCols;
              const l = side ? p : p + 1, r = side ? p + 1 : p;
              index2[k++] = l;
              index2[k++] = r;
              index2[k++] = r + delta;
              index2[k++] = l;
              index2[k++] = r + delta;
              index2[k++] = l + delta;
            }
            rimIndex = new THREE.BufferAttribute(index2, 1);
          }
          if (!slot2.rim) {
            const g = new THREE.BufferGeometry(), count2 = (span + 1) * outerCols;
            g.setIndex(rimIndex);
            g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count2 * 3), 3));
            g.setAttribute("normal", new THREE.BufferAttribute(new Int16Array(count2 * 3), 3, true));
            g.setAttribute("roadData", new THREE.BufferAttribute(new Float32Array(count2), 1));
            const material = new THREE.ShaderMaterial({
              vertexShader,
              fragmentShader,
              uniforms: slot2.surface.material.uniforms,
              defines: { WAVE_HORIZON: 1, LANTERN_CURVE: 1 }
            });
            const rim2 = slot2.rim = new THREE.Mesh(g, material);
            rim2.name = "Distant snow horizon";
            rim2.frustumCulled = false;
            scene.add(rim2);
          }
          const rim = slot2.rim;
          rim.visible = true;
          const first = detail.road ? Math.floor(a / jump) : a, last = detail.road ? Math.ceil(b / jump) : b;
          rim.geometry.setDrawRange(((detail.road ? span : 0) + first) * rimStride, (last - first) * rimStride);
          if (rim.userData.row === slot2.id) return;
          const { position, normal: normal2, roadData } = rim.geometry.attributes;
          for (let j = 0; j <= span; j++) for (let side = 0; side < 2; side++) {
            const k = 3 * ((j + 1) * cols + (side ? cols - 1 : 0));
            for (let i = 0; i <= outerSteps; i++) {
              const at = j * outerCols + side * (outerSteps + 1) + i;
              for (let d = 0; d < 3; d++) {
                position.array[at * 3 + d] = slot2.xyz[k + d];
                normal2.array[at * 3 + d] = slot2.normal[k + d];
              }
              roadData.array[at] = xs[side ? cols - 1 : 0];
            }
          }
          position.needsUpdate = normal2.needsUpdate = roadData.needsUpdate = true;
          rim.userData.row = slot2.id;
        }
        function update(t, s, camera) {
          if (!Number.isFinite(s)) return;
          selectRoadView(camera);
          const { lo, hi } = rangeForView(s, camera);
          const from = Math.floor(lo * steps), to = Math.ceil(hi * steps);
          for (const slot2 of slots) {
            const first = slot2.id * span;
            const a = Math.max(0, from - first), b = Math.min(span, to - first);
            const visible = slot2.row === lines && a < b;
            slot2.surface.visible = visible;
            if (visible) drawRows(slot2.surface.geometry, a, b, span);
            if (visible && lastLantern && lanternArc.value.w > 0 && lightUniforms2.fogLimit.value > 65) updateRim(slot2, a, b);
            else if (slot2.rim) slot2.rim.visible = false;
          }
        }
        const probe = {
          key: null,
          xyz: new Float32Array(6 * cols),
          relief: new Float32Array(2 * cols),
          profile: new Float32Array(16)
        };
        update.surface = (s, x) => {
          const f = s * steps, key = Math.floor(f), id = Math.floor(key / span), t = slot(id);
          if (t.id === id && t.row === lines) return sample(key - id * span + 1, f - key, x, t.xyz, t.relief, t.profile);
          if (key !== probe.key) {
            for (let j = 0; j < 2; j++) writeRow(j, (key + j) / steps, probe.xyz, probe.relief, probe.profile);
            probe.key = key;
          }
          return sample(0, f - key, x, probe.xyz, probe.relief, probe.profile);
        };
        update.ensure = ensure;
        update.wind = wind.update;
        ensure(0);
        update(0, 0);
        return update;
      }
    }
    function buildWheel(THREE, hub) {
      const root = new THREE.Group();
      root.name = "BMW \u2022 leather steering wheel";
      hub.add(root);
      const TAU = 2 * Math.PI, sin2 = Math.sin, cos2 = Math.cos, sq = (x) => x * x;
      const R = 0.178, r = 0.018, round = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);
      const V2 = (...a) => new THREE.Vector3(...a);
      let seed = 81432;
      const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      function grain() {
        const N = 256, m = 32, cell = N / m;
        const points = Array.from({ length: m * m }, () => [random(), random(), random()]);
        const relief = new Float32Array(N * N);
        const normals = new Uint8Array(N * N * 4), gloss = new Uint8Array(N * N * 4);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          const u2 = x / cell + 0.085 * sin2(0.32 * y) + 0.05 * cos2(0.61 * x);
          const v = y / cell + 0.071 * cos2(0.52 * x);
          let nearest = 100, next = 100, tone = 0;
          for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
            for (let i = Math.floor(u2) - 1; i <= Math.floor(u2) + 1; i++) {
              const [sx, sy, s] = points[(j + m) % m * m + (i + m) % m];
              const d = sq(i + sx - u2) + sq(j + sy - v);
              if (d < nearest) {
                next = nearest;
                nearest = d;
                tone = s;
              } else if (d < next) next = d;
            }
          }
          const plateau = Math.min(1, 2.4 * (Math.sqrt(next) - Math.sqrt(nearest)));
          const h2 = plateau * 0.56 + tone * 0.31 + random() * 0.13;
          relief[y * N + x] = h2;
          const t = 255 - Math.round(46 * h2);
          gloss.set([t, t, t, 255], (y * N + x) * 4);
        }
        const H = (x, y) => relief[(y + N) % N * N + (x + N) % N];
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          const dx = (H(x - 1, y) - H(x + 1, y)) * 0.62, dy = (H(x, y - 1) - H(x, y + 1)) * 0.62;
          const f = 127 / Math.hypot(dx, dy, 1);
          normals.set([128 + f * dx, 128 + f * dy, 128 + f, 255], (y * N + x) * 4);
        }
        function make(buf) {
          let t = new THREE.DataTexture(buf, N, N, THREE.RGBAFormat);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.generateMipmaps = true;
          t.magFilter = THREE.LinearFilter;
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.anisotropy = 4;
          t.needsUpdate = true;
          return t;
        }
        return [make(normals), make(gloss)];
      }
      const [normalMap, roughnessMap] = grain();
      const mat = (color, roughness, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
      const leather = (color, roughness, relief) => mat(color, roughness, 0.025, {
        normalMap,
        roughnessMap,
        normalScale: new THREE.Vector2(relief, relief),
        envMapIntensity: 0.7
      });
      const grip = leather(1513241, 0.39, 0.62), pad = leather(2368293, 0.55, 1.05);
      grip.userData.cabinRole = "wheelRim";
      pad.userData.cabinRole = "wheelPad";
      const spoke = leather(1907999, 0.49, 0.95), vinyl = leather(1513242, 0.54, 0.67);
      const rubber = mat(526345, 0.82), thread = mat(4999494, 0.68), blackChrome = mat(3618876, 0.26, 0.56);
      const bright = mat(12172995, 0.23, 0.74, { envMapIntensity: 1.04 });
      const add = (g, m, name) => {
        const mesh = new THREE.Mesh(g, m);
        mesh.name = name;
        root.add(mesh);
        return mesh;
      };
      function grid(n, k, compute, m, name, wrapU = false, wrapV = false) {
        const p = [], uv = [], tri = [];
        for (let j = 0; j <= k; j++) for (let i = 0; i <= n; i++) {
          const [x, y, z, u2, v] = compute(i / n, j / k, i, j);
          p.push(x, y, z);
          uv.push(u2, v);
          if (i < n && j < k) {
            const a = j * (n + 1) + i, b = a + n + 1;
            tri.push(a, a + 1, b, b, a + 1, b + 1);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(tri);
        g.computeVertexNormals();
        function weldNormals(i, j) {
          const attr = g.attributes.normal, a = V2().fromBufferAttribute(attr, i), b = V2().fromBufferAttribute(attr, j);
          a.add(b).normalize();
          attr.setXYZ(i, a.x, a.y, a.z);
          attr.setXYZ(j, a.x, a.y, a.z);
        }
        if (wrapU) for (let j = 0; j <= k; j++) weldNormals(j * (n + 1), j * (n + 1) + n);
        if (wrapV) for (let i = 0; i <= n; i++) weldNormals(i, k * (n + 1) + i);
        return add(g, m, name);
      }
      function turned(profile, m, name, planar = false) {
        let d = [0];
        for (let i = 1; i < profile.length; i++) d.push(d[i - 1] + Math.hypot(
          profile[i][0] - profile[i - 1][0],
          profile[i][1] - profile[i - 1][1]
        ));
        return grid(96, profile.length - 1, (u2, v, i, j) => {
          const [radius, z] = profile[j], x = cos2(TAU * u2) * radius, y = sin2(TAU * u2) * radius;
          return [x * 1e-3, y * 1e-3, z * 1e-3, planar ? x / 47 : u2 * 10, planar ? y / 47 : d[j] / 47];
        }, m, name, true);
      }
      function ring(radius, width, z, m, name) {
        const mesh = add(new THREE.TorusGeometry(radius * 1e-3, width * 1e-3, 10, 96), m, name);
        mesh.position.z = z * 1e-3;
        return mesh;
      }
      const joinAngles = [0.32, Math.PI - 0.32, Math.PI + 0.27, TAU - 0.27, Math.PI * 1.5 - 0.22, Math.PI * 1.5 + 0.22];
      const distance = (a, b) => Math.abs(Math.atan2(sin2(a - b), cos2(a - b)));
      function rimCoords(a, b, offset = 0) {
        const extra = 38e-4 * Math.exp(-sq((Math.abs(cos2(a)) - 0.937) / 0.044)) * Math.max(0, sin2(a) * 3);
        const inner = Math.max(0, -cos2(b));
        let groove = 63e-5 * Math.exp(-sq(distance(b, Math.PI - 0.32) / 0.062));
        for (const angle of joinAngles) groove += 48e-5 * Math.exp(-sq(distance(a, angle) / 7e-3));
        const thickness = r + offset - groove;
        const d = R + round(cos2(b), 0.96) * (thickness + inner * extra);
        const z = round(sin2(b), 0.95) * (thickness * 0.956 + extra * 0.31);
        return [d * cos2(a), d * sin2(a), z];
      }
      grid(320, 40, (u2, v) => [...rimCoords(u2 * TAU, v * TAU), u2 * 27, v * 3], grip, "Hand-finished rim", true, true);
      const seamData = [], seamNormals = [], seamFaces = [];
      function cord(samples, radius) {
        const curve2 = new THREE.CatmullRomCurve3(samples);
        const geo = new THREE.TubeGeometry(curve2, Math.max(3, samples.length - 1), radius, 5, false);
        const offset = seamData.length / 3;
        seamData.push(...geo.attributes.position.array);
        seamNormals.push(...geo.attributes.normal.array);
        for (const i of geo.index.array) seamFaces.push(i + offset);
        geo.dispose();
      }
      function finishCords(material, name) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(seamData, 3));
        geo.setAttribute("normal", new THREE.Float32BufferAttribute(seamNormals, 3));
        geo.setIndex(seamFaces.slice());
        add(geo, material, name);
        seamData.length = seamNormals.length = seamFaces.length = 0;
      }
      const run = (n, fn) => Array.from({ length: n + 1 }, (_, i) => V2(...fn(i / n)));
      for (const a of joinAngles) cord(run(31, (t) => rimCoords(a, t * TAU, 26e-5)), 46e-5);
      cord(run(256, (t) => rimCoords(t * TAU, Math.PI - 0.32, 53e-5)), 55e-5);
      finishCords(rubber, "Recessed leather panel seams");
      for (let i = 0; i < 164; i++) {
        const a = TAU * i / 164;
        if (joinAngles.some((x) => distance(a, x) < 0.022)) continue;
        for (let side of [-1, 1]) {
          cord(run(3, (t) => rimCoords(a + 0.026 * t, Math.PI - 0.32 + side * (0.14 - 0.12 * t), 46e-5 + 12e-5 * sin2(Math.PI * t))), 32e-5);
        }
      }
      finishCords(thread, "Cross stitches on inner rim");
      turned([[32, -86], [40, -84], [42, -80], [42, -53], [50, -50], [52, -35], [50, -28]], rubber, "Steering boss");
      turned([[45, -56], [52, -53], [56, -47], [65, -41], [71, -31], [73, -21], [73, -15], [69, -11], [51, -9]], vinyl, "Horn bucket");
      ring(71.1, 1.2, -17, rubber, "Horn return gap");
      function arm(angle, bottom) {
        const lens = bottom ? [
          [39, 0, -15, 49, 21],
          [59, 0, -16, 39, 20],
          [72, 0, -17, 32, 18],
          [85, 0, -17, 26, 17],
          [100, 0, -16, 23, 16],
          [114, 0, -13, 21, 15],
          [120, 0, -11, 20.5, 15],
          [130, 0, -9, 20, 15],
          [141, 0, -6, 20, 15],
          [151, 0, -4, 22, 15],
          [159, 0, -2, 26, 14.4],
          [165, 0, -1, 30, 13],
          [171, 0, 0, 33, 11.8]
        ] : [
          [38, 0, -17, 43, 22],
          [51, 0, -16, 37, 22],
          [64, 0, -16, 32, 21],
          [76, 0, -15, 29, 20],
          [83, 0, -14, 27.3, 19],
          [91, 0, -13, 26.5, 18.3],
          [109, 0, -10, 25, 17.1],
          [128, 0, -7, 23.5, 16.3],
          [141, 0, -5, 22, 15.2],
          [152, 0, -3, 22.4, 14.8],
          [160, 0, -1.7, 25, 14.2],
          [165, 0, -1, 29, 13],
          [171, 0, 0, 33, 11.4]
        ];
        const gap = bottom ? 122 : 84;
        const frame = (x, b, e = 0) => {
          let k = 1;
          while (k < lens.length - 1 && lens[k][0] < x) k++;
          const l = lens[k - 1], r2 = lens[k], f = (x - l[0]) / (r2[0] - l[0]);
          const [, off, depth, w2, h2] = l.map((v, i) => v + (r2[i] - v) * f);
          const y = off + round(cos2(b), 0.69) * (w2 + e);
          const z = depth - round(sin2(b), 0.69) * (h2 + e);
          return [(x * cos2(angle) - y * sin2(angle)) * 1e-3, (x * sin2(angle) + y * cos2(angle)) * 1e-3, z * 1e-3];
        };
        const part = (x1, x2, m, name, extra) => {
          const knots = [x1, ...lens.map((l) => l[0]).filter((x) => x > x1 && x < x2), x2];
          grid(knots.length - 1, 36, (u2, v, i, j) => {
            const x = knots[i], bevel = i === 0 || i === knots.length - 1 ? -0.7 : 0;
            return [...frame(x, v * TAU, extra + bevel), x / 39, v * 4];
          }, m, name, false, true);
        };
        part(39, gap - 1.6, pad, "Padded horn wing", 0.6);
        part(gap - 1.6, gap + 1.6, rubber, "Inset switch gap", -0.35);
        part(gap + 1.6, 171, spoke, "Spoke collar", 0);
        const trim = (x1, x2, m, e) => {
          grid(4, 36, (u2, v) => [...frame(x1 + (x2 - x1) * u2, v * TAU, e + 0.4 * sin2(u2 * Math.PI)), u2, v], m, "Trim", false, true);
        };
        trim(gap - 2.9, gap - 1.2, blackChrome, 0.22);
        if (bottom) trim(gap + 1.1, gap + 3.1, bright, 0.14);
        trim(146, 147.2, rubber, -0.12);
      }
      arm(0.122, false);
      arm(Math.PI - 0.122, false);
      arm(-Math.PI / 2, true);
      turned([[55, -33], [63, -31], [69, -24], [71, -15], [70.7, -9], [69, -6], [65, -3], [62, -2], [57, -1]], spoke, "Horn rim");
      ring(61.5, 0.85, -2.1, rubber, "Horn rim reveal");
      turned([
        [57, -6],
        [60, -3],
        [60.8, -1],
        [60.4, 0.85],
        [58.2, 2.3],
        [55, 3.8],
        [47, 5.1],
        [36, 6.45],
        [30, 6.7],
        [27.2, 6.3],
        [25, 5.3],
        [23.9, 4.4],
        [23, 4.2],
        [21.5, 4.2],
        [20, 5]
      ], pad, "Embossed horn pad", true);
      turned([[22.5, 3.6], [23.1, 4], [23.4, 4.7], [23.25, 5.7], [22.7, 6.4], [21.6, 6.7], [20.7, 6.6]], blackChrome, "Roundel recess");
      ring(21.3, 0.73, 6.7, bright, "Polished roundel bezel");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 512;
      const c = canvas.getContext("2d");
      c.translate(256, 256);
      c.fillStyle = "#07090c";
      c.fillRect(-256, -256, 512, 512);
      function circle(rad, stroke, width) {
        c.strokeStyle = stroke;
        c.lineWidth = width;
        c.beginPath();
        c.arc(0, 0, rad, 0, TAU);
        c.stroke();
      }
      for (let i = 0; i < 4; i++) {
        c.fillStyle = i % 2 ? "#f1f3f5" : "#1675c5";
        c.beginPath();
        c.moveTo(0, 0);
        c.arc(0, 0, 151, i * TAU / 4, (i + 1) * TAU / 4);
        c.closePath();
        c.fill();
      }
      c.strokeStyle = "#c9ccd0";
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(-151, 0);
      c.lineTo(151, 0);
      c.moveTo(0, -151);
      c.lineTo(0, 151);
      c.stroke();
      circle(153, "#d7d9de", 5);
      circle(247, "#a3abb0", 3);
      circle(251, "#fafbfc", 3);
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = "900 88px Arial, sans-serif";
      c.fillStyle = "#f8f8fa";
      for (let j = 0; j < 3; j++) {
        c.save();
        c.rotate((j - 1) * 0.86);
        c.translate(0, -196);
        c.scale(1.05, 0.95);
        c.fillText("BMW"[j], 0, 0);
        c.restore();
      }
      const badge = new THREE.CanvasTexture(canvas);
      badge.colorSpace = THREE.SRGBColorSpace;
      badge.anisotropy = 4;
      const enamel = new THREE.MeshPhysicalMaterial({
        map: badge,
        roughness: 0.27,
        metalness: 0.1,
        clearcoat: 1,
        clearcoatRoughness: 0.14,
        envMapIntensity: 0.74
      });
      const roundelMesh = grid(96, 8, (u2, v) => {
        const radius = 1 - v, x = radius * cos2(u2 * TAU), y = radius * sin2(u2 * TAU);
        return [0.0212 * x, 0.0212 * y, 69e-4 + 135e-5 * (1 - radius * radius), 0.5 + x * 0.5, 0.5 + y * 0.5];
      }, enamel, "BMW enamel roundel", true);
      roundelMesh.userData.badgeFor = "e30";
      roundelMesh.userData.noMerge = true;
      for (const kind of ["quattro", "gti"]) {
        const altMat = new THREE.MeshPhysicalMaterial({
          map: makeWheelBadgeTexture(THREE, kind),
          roughness: 0.27,
          metalness: 0.14,
          clearcoat: 1,
          clearcoatRoughness: 0.14,
          envMapIntensity: 0.78
        });
        const altMesh = new THREE.Mesh(roundelMesh.geometry, altMat);
        altMesh.name = kind === "quattro" ? "Ur-Quattro horn emblem" : "Rallye 16V horn emblem";
        altMesh.userData.badgeFor = kind;
        altMesh.userData.noMerge = true;
        altMesh.visible = false;
        root.add(altMesh);
      }
      const stripeArc = 0.135;
      const stripeGeo = new THREE.TorusGeometry(R, r + 1.2e-3, 14, 10, stripeArc);
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xe03224,
        emissive: 0xe03224,
        emissiveIntensity: 0.24,
        roughness: 0.65,
        metalness: 0.04
      });
      const rallyStripe = add(stripeGeo, stripeMat, "12-o'clock rally marker");
      rallyStripe.rotation.z = Math.PI / 2 - stripeArc / 2;
      rallyStripe.userData.isRallyStripe = true;
      rallyStripe.userData.noMerge = true;
      rallyStripe.visible = false;
      return root;
    }
    function buildCluster(THREE, cluster) {
      const scale = 7, tau = Math.PI * 2, deg = Math.PI / 180;
      const frame = new THREE.Group();
      frame.scale.set(1e-3, 1e-3, 42e-5);
      frame.name = "Analogue instruments";
      cluster.add(frame);
      function paint(w2, h2, ratio = scale) {
        const c = document.createElement("canvas");
        c.width = w2 * ratio;
        c.height = h2 * ratio;
        const g2 = c.getContext("2d");
        g2.setTransform(ratio, 0, 0, ratio, c.width / 2, c.height / 2);
        return g2;
      }
      function map(ctx) {
        const tex = new THREE.CanvasTexture(ctx.canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        return tex;
      }
      const main = paint(324, 134);
      let g = main;
      const hot = "#ff9f66", orange = "#ff804a", small = "#dc693c", red = "#ff3920";
      function rect(x, y, w2, h2, c) {
        g.fillStyle = c;
        g.fillRect(x, y, w2, h2);
      }
      function disk(x, y, r, c) {
        g.fillStyle = c;
        g.beginPath();
        g.arc(x, y, r, 0, tau);
        g.fill();
      }
      function grad(x, y, r, stops) {
        const q = g.createRadialGradient(x, y, 0, x, y, r);
        for (const [a, b] of stops) q.addColorStop(a, b);
        disk(x, y, r, q);
      }
      function segment(x, y, x1, y1, w2, c) {
        g.strokeStyle = c;
        g.lineWidth = w2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x1, y1);
        g.stroke();
      }
      function text(s, x, y, size, c = hot, compress = 0.84, face2 = "Arial") {
        g.save();
        g.fillStyle = c;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.font = "bold " + size + "px " + face2 + ", Helvetica, sans-serif";
        g.translate(x, y);
        g.scale(compress, 1);
        g.fillText(String(s), 0, 0.05 * size);
        g.restore();
      }
      function ring(r, a, b, w2, c) {
        g.strokeStyle = c;
        g.lineWidth = w2;
        g.beginPath();
        g.arc(0, 0, r, (a - 90) * deg, (b - 90) * deg);
        g.stroke();
      }
      function tick(r, d, len, w2, c) {
        const sn = Math.sin(d * deg), cs2 = -Math.cos(d * deg);
        segment((r - len) * sn, (r - len) * cs2, r * sn, r * cs2, w2, c);
      }
      function label(s, r, d, size, c = hot, compress = 0.84) {
        text(s, r * Math.sin(d * deg), -r * Math.cos(d * deg), size, c, compress);
      }
      function local(x, y, draw) {
        g.save();
        g.translate(x, y);
        draw();
        g.restore();
      }
      function counter(x, y, s, w2, h2, dec) {
        const left = x - s.length * w2 * 0.5;
        rect(left - 0.8, y - h2 * 0.5 - 0.8, s.length * w2 + 1.6, h2 + 1.6, "#29140c");
        rect(left - 0.6, y - h2 * 0.5 - 0.6, s.length * w2 + 1.2, h2 + 1.2, "#040303");
        for (let i = 0; i < s.length; i++) {
          const pale = dec && i === s.length - 1, l = left + w2 * i;
          const shade = g.createLinearGradient(0, y - h2 * 0.5, 0, y + h2 * 0.5);
          shade.addColorStop(0, pale ? "#5c3221" : "#090604");
          shade.addColorStop(0.57, pale ? "#fdb172" : "#2f1812");
          shade.addColorStop(1, pale ? "#834727" : "#0d0705");
          rect(l + 0.16, y - h2 * 0.5, w2 - 0.32, h2, shade);
          text(s[i], l + w2 * 0.49, y + (i === s.length - 1 ? 0.09 : 0), h2 * 0.91, pale ? "#34180e" : "#f19563", 0.83, "Courier New");
        }
      }
      rect(-162, -67, 324, 134, "#070707");
      const gauges = [[-51, -8, 46], [51, -8, 46], [-125, 14, 20], [125, 14, 20]];
      for (const [x, y, r] of gauges) {
        local(x, y, () => {
          grad(0, 0, r + 0.12, [[0, "#040202"], [0.49, "#060301"], [0.83, "#090302"], [0.956, "#050202"], [1, "#070303"]]);
          ring(r - 1, 0, 360, 0.32, "#38150d");
        });
      }
      local(-51, -8, () => {
        for (let k = 0; k <= 48; k++) {
          const t = -131 + 262 * k / 48;
          if (k % 4 === 0) {
            tick(43, t, 6.45, 1.53, hot);
            label(k * 5, 32.45, t, 6.2, hot, 0.76);
          } else if (k % 2 === 0) tick(43, t, 4.35, 0.97, orange);
          else tick(43, t, 1.95, 0.49, small);
        }
        for (let k = 1; k < 15; k++) {
          const t = -131 + 262 * k * 16.0934 / 240;
          tick(27.5, t, k % 2 ? 1.05 : 1.75, 0.41, "#d96939");
          if (k % 2 === 0) label(k * 10, 23.1, t, 3.3, "#da7c4c", 0.75);
        }
        counter(0, -11.6, "183626", 4.38, 6.1, false);
        counter(0, 11.1, "3046", 4.53, 5.75, true);
        text("km/h", 0, 26.8, 4.45, orange, 0.89);
        text("MPH", 0, 31.7, 2.4, "#c77345", 0.91);
        text("VDO", 0, 38.8, 2.05, "#945031", 0.96);
      });
      local(51, -8, () => {
        ring(40.15, 85, 110, 5.31, "#c0210b");
        for (let i = 0; i < 6; i++) tick(42.85, 85 + i * 4.4, 5.5, 0.9, red);
        for (let k = 0; k <= 28; k++) {
          const t = -111 + 221 * k / 28;
          if (k % 4 === 0) {
            tick(43, t, 7.23, 1.55, k === 28 ? "#ff8b57" : hot);
            label(k / 4, 31.7, t, 7.05, hot, 0.89);
          } else if (k % 2 === 0) tick(43, t, 4.25, 0.875, orange);
          else tick(43, t, 1.7, 0.45, small);
        }
        text("1/min", 0, -16, 3.91, orange, 0.93);
        text("x 1000", 0, -11.4, 3.9, orange, 0.93);
        ring(40, 132, 228, 7, "#170906");
        for (let k = 0; k <= 20; k++) {
          const t = 226 - 92 * k / 20;
          tick(42, t, k % 5 === 0 ? 5.4 : 2.6, k % 5 === 0 ? 1.02 : 0.42, k % 5 === 0 ? hot : orange);
          if (k % 5 === 0) label(k, 33.4, t, 3.85, orange, 0.82);
        }
        text("l/100 km", 0, 24, 2.94, orange, 0.8);
      });
      local(-125, 14, () => {
        ring(16.7, -63, -52, 3.4, "#ae270f");
        for (let k = 0; k <= 4; k++) tick(17.9, -62 + k * 31, k % 2 === 0 ? 4.6 : 2.56, k % 2 === 0 ? 1.25 : 0.85, hot);
        label("0", 10.8, -65, 3.44);
        label("1/2", 10.77, 0, 3.64);
        label("1", 10.8, 65, 3.44);
        rect(-2, -4.7, 3.6, 5.4, orange);
        rect(-1.46, -4.1, 2.57, 2.03, "#35120a");
        rect(-2.51, 0.7, 4.65, 0.78, hot);
        segment(1.7, -4.45, 3.45, -2.81, 0.61, orange);
        segment(3.35, -3, 3.35, 0, 0.61, orange);
        segment(3.35, 0, 2.35, 0, 0.61, orange);
        segment(2.35, 0, 2.35, -2, 0.61, orange);
      });
      local(125, 14, () => {
        ring(16.43, -65, -46, 3.95, "#57758f");
        ring(16.41, 46, 65, 3.92, red);
        for (let i = -1; i <= 1; i++) tick(18.35, 30 * i, i === 0 ? 5 : 3.85, 1.06, hot);
        segment(-1.3, -7, -1.3, -1, 1.07, orange);
        disk(-1.3, -1, 1.49, hot);
        for (let i = 0; i < 3; i++) segment(-1.17, -6.95 + i * 1.6, 0.59, -6.95 + i * 1.6, 0.54, orange);
        for (let i = 0; i < 2; i++) for (let j = -4; j < 4; j++) segment(j, 2 + i * 1.6 + 0.5 * Math.sin(j * 2.35), j + 1, 2 + i * 1.6 + 0.5 * Math.sin((j + 1) * 2.35), 0.51, orange);
      });
      const bleed = document.createElement("canvas");
      bleed.width = g.canvas.width;
      bleed.height = g.canvas.height;
      bleed.getContext("2d").drawImage(g.canvas, 0, 0);
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "lighter";
      for (const [px2, opacity] of [[0.68, 0.22], [1.83, 0.112]]) {
        g.filter = "blur(" + scale * px2 + "px)";
        g.globalAlpha = opacity;
        g.drawImage(bleed, 0, 0);
      }
      g.restore();
      const face = paint(324, 134);
      g = face;
      const enamel = g.createLinearGradient(0, -67, 0, 67);
      enamel.addColorStop(0, "#070606");
      enamel.addColorStop(0.48, "#100d0d");
      enamel.addColorStop(1, "#080808");
      rect(-162, -67, 324, 134, enamel);
      let seed = 64073;
      const rnd2 = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      for (let i = 0; i < 24e3; i++) disk(rnd2() * 324 - 162, rnd2() * 134 - 67, rnd2() * 0.16, "rgba(151,133,118,.05)");
      const ink = "#373534";
      rect(-147, 41, 294, 16, "#020202");
      rect(-147, 41.25, 294, 0.57, "#1d1918");
      function lamp(cx, cy, s) {
        rect(cx - 7.6, cy - 4.8, 15.2, 9.6, "#0e0e0e");
        if (s) text(s, cx, cy, 4.17, ink, 0.91);
      }
      const warnings = ["", "(!)", "ABS", "", "CHECK", "", "", ""];
      for (let i = 0; i < 8; i++) lamp(18 + i * 17, 49, warnings[i]);
      local(18, 49, () => {
        grad(0, 0, 10, [[0, "rgba(255,169,66,.85)"], [0.27, "rgba(255,134,41,.37)"], [1, "rgba(253,119,42,0)"]]);
        rect(-2.96, -1.27, 5.92, 2.54, "#ffb84e");
        rect(-1.82, -0.79, 3.64, 1.58, "#ffeeb9");
      });
      local(69, 49, () => {
        rect(-4, -2.45, 8, 4.64, ink);
        rect(-3.45, -1.88, 6.9, 3.5, "#121212");
        rect(-2.9, -3.15, 1.5, 0.7, ink);
        rect(1.4, -3.15, 1.5, 0.7, ink);
        text("-  +", 0, -0.17, 3.23, ink);
      });
      local(103, 49, () => {
        rect(-3, -1.7, 5.5, 3.6, ink);
        segment(-3, 1, -5, -2, 1.03, ink);
        segment(-5, -2, -2.6, -2, 0.65, ink);
        segment(2, 0, 5, -2, 1, ink);
        segment(-0.5, -1, -0.5, -3, 0.75, ink);
        segment(-2, -3, 1, -3, 0.68, ink);
        disk(5.2, 0.53, 0.74, ink);
      });
      local(120, 49, () => {
        ring(2.7, 0, 360, 0.57, ink);
        text("P", 0, 0, 3.75, ink);
      });
      local(137, 49, () => {
        for (let i = -1; i <= 1; i++) segment(-4, -0.92 + i * 1.24, -1.35, -1.6 + i * 1.24, 0.5, ink);
        ring(2.4, 0, 180, 0.7, ink);
      });
      for (let i = 0; i < 7; i++) rect(-32 + 5.23 * i, 47.41, 4.2, 2.92, i === 6 ? "#210f0e" : "#0d1810");
      text("SERVICE", -15, 52.55, 2.35, "#312e28");
      local(-85, 49, () => {
        ring(2.6, -72, 74, 0.68, ink);
        segment(0.66, -2.36, 0.66, 2.4, 0.62, ink);
        for (let i = -1; i < 2; i++) segment(-3.55, 1.56 * i, -0.41, 1.56 * i, 0.58, ink);
      });
      for (const dir of [-1, 1]) {
        local(dir * 11, -51, () => {
          g.scale(dir, 1);
          rect(-3.6, -0.87, 4.38, 1.74, "#131b13");
          g.beginPath();
          g.moveTo(0.3, -2.6);
          g.lineTo(3.67, 0);
          g.lineTo(0.3, 2.6);
          g.closePath();
          g.fill();
        });
      }
      for (const [x, y] of [[0, -37], [-95, 26], [95, 26]]) {
        grad(x, y, 2.8, [[0, "#181615"], [0.77, "#0b0909"], [0.9, "#282425"], [1, "#080707"]]);
        segment(x - 1, y - 0.67, x + 1, y + 0.67, 0.6, "#030303");
      }
      function addMesh(geo, material, z, name) {
        const obj = new THREE.Mesh(geo, material);
        obj.name = name;
        obj.position.z = z;
        frame.add(obj);
        return obj;
      }
      function unlit(ctx, opts = {}) {
        return new THREE.MeshBasicMaterial({ map: map(ctx), toneMapped: false, ...opts });
      }
      const clusterFaceMat = unlit(main, { color: new THREE.Color(2.62, 1.11, 1.03) });
      clusterFaceMat.userData.isClusterBacklight = true;
      addMesh(new THREE.PlaneGeometry(324, 134), clusterFaceMat, -5, "Illuminated instrument faces");
      const plate = new THREE.Shape();
      plate.moveTo(-162, -67);
      plate.lineTo(-162, 67);
      plate.lineTo(162, 67);
      plate.lineTo(162, -67);
      plate.closePath();
      const ps = [], cs = [], ids = [];
      for (const [x, y, r] of gauges) {
        const hole = new THREE.Path();
        hole.absarc(x, -y, r + 1.45, 0, tau, false);
        plate.holes.push(hole);
        const layers = [[r + 1.55, -0.56, 0.014], [r + 0.99, -0.09, 9e-3], [r + 0.46, -0.08, 5e-3], [r, -0.56, 27e-4], [r - 0.02, -4.97, 12e-4]];
        const count = r < 30 ? 64 : 112;
        for (let a = 0; a < count; a++) {
          const alpha = a * tau / count, co = Math.cos(alpha), si = Math.sin(alpha);
          for (let j = 0; j < layers.length; j++) {
            const [radius, z, grey] = layers[j];
            const shade = grey * (1 - 0.53 * si + 0.18 * co);
            const id = ps.length / 3, next = a === count - 1 ? id - (count - 1) * layers.length : id + layers.length;
            ps.push(x + radius * co, -y + radius * si, z);
            cs.push(shade, shade * 0.9, shade * 0.88);
            if (j < layers.length - 1) ids.push(id, next, id + 1, next, next + 1, id + 1);
          }
        }
      }
      const front = new THREE.ShapeGeometry(plate, 56);
      const pos = front.getAttribute("position"), uv = front.getAttribute("uv");
      for (let i = 0; i < pos.count; i++) uv.setXY(i, 0.5 + pos.getX(i) / 324, 0.5 + pos.getY(i) / 134);
      addMesh(front, new THREE.MeshStandardMaterial({ map: map(face), roughness: 0.65 }), -0.56, "Graphite warning panel");
      const bevel = new THREE.BufferGeometry();
      bevel.setIndex(ids);
      bevel.setAttribute("position", new THREE.Float32BufferAttribute(ps, 3));
      bevel.setAttribute("color", new THREE.Float32BufferAttribute(cs, 3));
      bevel.computeVertexNormals();
      const grain = new Float32Array(ps.length / 3);
      for (let i = 0; i < grain.length; i++) {
        grain[i] = 0.023 * Math.sin(ps[i * 3] * 1.73 + ps[i * 3 + 1] * 0.83) + 0.013 * Math.sin(i * 31.7);
      }
      bevel.setAttribute("grain", new THREE.BufferAttribute(grain, 1));
      const graphite = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0,
        side: THREE.DoubleSide
      });
      graphite.name = "Matte graphite instrument bezels";
      graphite.onBeforeCompile = (shader) => {
        shader.vertexShader = "attribute float grain; varying float vBezelGrain;\n" + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvBezelGrain=grain;");
        shader.fragmentShader = "varying float vBezelGrain;\n" + shader.fragmentShader.replace("#include <lights_fragment_begin>", `
        float bezelRoughness=material.roughness;
        material.roughness=min(1.0,bezelRoughness+vBezelGrain);
        #include <lights_fragment_begin>
        material.roughness=bezelRoughness;
      `);
      };
      addMesh(bevel, graphite, 0, "Bevels and recessed gauge wells");
      function pointer(x, y, length, width, tail, diameter, z, name) {
        const w2 = diameter + 6, h2 = length + tail + 6;
        g = paint(w2, h2, 10);
        g.translate(0, h2 * 0.5 - tail - 3);
        const geom = new THREE.PlaneGeometry(w2, h2);
        geom.translate(0, (length - tail) * 0.5, 0);
        g.shadowColor = "rgba(0,0,0,.86)";
        g.shadowBlur = 10;
        g.shadowOffsetX = 5;
        g.shadowOffsetY = 9;
        segment(0, tail, 0, -length, width * 1.05, "#731b08");
        g.shadowOffsetX = g.shadowOffsetY = 0;
        g.shadowColor = "#fb3909";
        g.shadowBlur = 17;
        g.beginPath();
        g.moveTo(-width * 0.78, tail);
        g.lineTo(-width * 0.28, -length);
        g.lineTo(width * 0.28, -length);
        g.lineTo(width * 0.78, tail);
        g.closePath();
        g.fillStyle = "#ff8d50";
        g.fill();
        g.shadowBlur = 0;
        segment(0, tail - 0.35, 0, -length, 0.49 * width, "#ffddac");
        const r = diameter * 0.5;
        grad(0, 0, r, [[0, "#211b18"], [0.75, "#160d0a"], [0.86, "#361c12"], [0.93, "#140c08"], [1, "#080505"]]);
        ring(r * 0.79, -73, 29, 0.28, "#563526");
        const nt = activeVehicle.needleTint;
        const m = unlit(g, { color: new THREE.Color(nt[0], nt[1], nt[2]), transparent: true, depthWrite: false, alphaTest: 8e-3 });
        m.userData.isClusterNeedle = true;
        const p = addMesh(geom, m, z, name);
        p.position.x = x;
        p.position.y = -y;
        return p;
      }
      const speedHand = pointer(-51, -8, 40, 1.55, 7, 8, -2.1, "Road speed");
      const tachHand = pointer(51, -8, 39, 1.58, 7, 8, -2.1, "Engine speed");
      const fuelHand = pointer(-125, 14, 16, 1.16, 5, 4, -2.3, "Fuel");
      const tempHand = pointer(125, 14, 16, 1.19, 5, 4, -2.3, "Coolant");
      const ecoHand = pointer(51, -8, 19, 0.78, 3, 3, -3.7, "Econometer");
      ecoHand.position.y -= 22;
      function updateGauges(t, speed, rpm) {
        speedHand.rotation.z = deg * (131 - 262 * Math.min(1, Math.max(0, speed / 240)));
        tachHand.rotation.z = deg * (111 - 221 * Math.min(1, Math.max(0, rpm / 7e3)));
        fuelHand.rotation.z = deg * (43 + 0.46 * Math.sin(t * 1.7));
        tempHand.rotation.z = deg * (3.25 + 0.4 * Math.cos(t * 0.42));
        ecoHand.rotation.z = deg * (180 + 52 * Math.max(-1, Math.min(1, (rpm - 4450) / 2510)) + 4 * Math.sin(2.7 * t));
      }
      updateGauges(0, 80, 3700);
      return updateGauges;
    }
    function buildRadio(THREE, cabin2) {
      const T2 = THREE;
      const canvas = document.createElement("canvas");
      canvas.width = 2048;
      canvas.height = 1024;
      const g = canvas.getContext("2d");
      g.fillStyle = "#000";
      g.fillRect(0, 0, canvas.width, canvas.height);
      const texture = new T2.CanvasTexture(canvas);
      texture.colorSpace = T2.SRGBColorSpace;
      texture.anisotropy = 4;
      const finish = (color, roughness, metalness = 0.02, extras = {}) => new T2.MeshStandardMaterial({ color, roughness, metalness, ...extras });
      const resin = finish(1907740, 0.57), recess = finish(394759, 0.88);
      const graphite = finish(2302499, 0.39), satin = finish(5526101, 0.28, 0.19);
      const dial = finish(1052688, 0.48), nickel = finish(7960436, 0.27, 0.54);
      const symbols = finish(1578775, 0.47, 0.03, { emissive: 16770785, emissiveMap: texture, emissiveIntensity: 2.55 });
      const source = new T2.Object3D(), pose = new T2.Matrix4(), arrays = /* @__PURE__ */ new Map();
      function panel(x, y, z, rx) {
        source.position.set(x, y, z);
        source.rotation.set(rx, -0.14, 0, "YXZ");
        source.scale.setScalar(1e-3);
        source.updateMatrix();
        pose.copy(source.matrix);
        source.scale.setScalar(1);
      }
      function part(geometry, m, x, y, z, rx = 0, ry = 0, rz = 0) {
        source.position.set(x, y, z);
        source.rotation.set(rx, ry, rz, "ZYX");
        source.updateMatrix();
        geometry.applyMatrix4(source.matrix).applyMatrix4(pose);
        if (!arrays.has(m)) arrays.set(m, { p: [], n: [], uv: [], i: [] });
        const a = arrays.get(m), base = a.p.length / 3, attrs = geometry.attributes;
        a.p.push(...attrs.position.array);
        a.n.push(...attrs.normal.array);
        a.uv.push(...attrs.uv.array);
        if (geometry.index) for (const e of geometry.index.array) a.i.push(e + base);
        else for (let j = 0; j < attrs.position.count; j++) a.i.push(j + base);
        geometry.dispose();
      }
      function box(m, x, y, z, w2, h2, d, r = 0, rx = 0, ry = 0, rz = 0) {
        const div = r ? 3 : 1;
        const geo = new T2.BoxGeometry(w2, h2, d, div, div, div);
        if (r > 0) {
          const p = geo.attributes.position, n = geo.attributes.normal;
          const half = [w2 / 2, h2 / 2, d / 2];
          r = Math.min(r, ...half) * 0.995;
          const vector = new T2.Vector3(), anchor = new T2.Vector3();
          for (let j = 0; j < p.count; j++) {
            vector.fromBufferAttribute(p, j);
            anchor.copy(vector);
            for (let a = 0; a < 3; a++) {
              const v = vector.getComponent(a), s = Math.sign(v);
              const inner = s * (half[a] - r);
              anchor.setComponent(a, inner);
              if (Math.abs(v) < half[a] * 0.8) vector.setComponent(a, inner);
            }
            vector.sub(anchor).normalize();
            n.setXYZ(j, vector.x, vector.y, vector.z);
            vector.multiplyScalar(r).add(anchor);
            p.setXYZ(j, vector.x, vector.y, vector.z);
          }
        }
        part(geo, m, x, y, z, rx, ry, rz);
      }
      function cyl(m, x, y, z, r, d) {
        part(new T2.CylinderGeometry(r, r + 0.23, d, 36), m, x, y, z, Math.PI * 0.5);
      }
      let u0 = 8, v0 = 8, nextH = 0;
      const amber2 = "#f28348", dim = "#b65a31", bright = "#ffa05d", red = "#f04023", rad = Math.PI / 180;
      function label(x, y, z, w2, h2, draw, rz = 0) {
        const s = 6, W = Math.ceil(w2 * s), H = Math.ceil(h2 * s);
        if (u0 + W >= canvas.width - 6) {
          v0 += nextH + 12;
          u0 = 8;
          nextH = 0;
        }
        nextH = Math.max(nextH, H);
        const geo = new T2.PlaneGeometry(w2, h2), uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, (u0 + W * uv.getX(i)) / canvas.width, 1 - (v0 + H * (1 - uv.getY(i))) / canvas.height);
        }
        g.save();
        g.translate(u0 + W / 2, v0 + H / 2);
        g.scale(s, s);
        g.beginPath();
        g.rect(-w2 / 2, -h2 / 2, w2, h2);
        g.clip();
        g.lineJoin = "round";
        g.lineCap = "round";
        g.shadowBlur = 3.4;
        g.shadowColor = "#9a2200";
        draw();
        g.restore();
        u0 += W + 12;
        part(geo, symbols, x, y, z, 0, 0, rz);
      }
      function text(str, x, y, size, color = amber2, stretch = 0.86) {
        g.save();
        g.font = "bold " + size + "px Arial, Helvetica, sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.translate(x, y);
        g.scale(stretch, 1);
        g.fillStyle = color;
        g.fillText(str, 0, 0.13);
        g.restore();
      }
      function line(points, w2 = 1, color = amber2, loop = false) {
        g.beginPath();
        g.moveTo(points[0], points[1]);
        for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
        if (loop) g.closePath();
        g.lineWidth = w2;
        g.strokeStyle = color;
        g.stroke();
      }
      panel(0.312, 0.855, -0.695, -0.045);
      box(resin, 0, 0, -13, 255, 75, 35, 6);
      box(recess, 0, 2, 4, 247, 60, 7, 3.8);
      for (const k of [-1, 1]) {
        const x = k * 54.5;
        box(dial, x, 2, 6, 106, 52, 5, 2.4);
        box(recess, x, 2, 9, 101, 47, 2, 0.75);
        for (let i = 0; i < 9; i++) box(dial, x + (i - 4) * 10.8, 2, 13, 1.3, 44, 8, 0.35, 0, 0.27 * k);
        for (let i = 0; i < 5; i++) {
          const y = 2 + (i - 2) * 9.1;
          box(graphite, x, y, 17, 100, 2.2, 15, 0.9, -0.15);
          box(satin, x, y + 1.04, 24.21, 99, 0.58, 1.16, 0.22, -0.15);
        }
        box(dial, x - k * 3, -7, 26, 16.3, 4.2, 5, 1.2);
        box(satin, x - k * 3, -6.8, 28.5, 15, 1.2, 0.65, 0.25);
        for (let i = 0; i < 5; i++) box(graphite, x - k * 3 + (i - 2) * 2.65, -7, 29, 1, 3.1, 0.68, 0.21);
        box(dial, k * 115, 2, 11, 11.3, 40, 9, 2);
        for (let i = -6; i <= 6; i++) {
          const a = i * 0.146;
          box(i === 0 ? nickel : satin, k * 115, 2 + 17 * Math.sin(a), 6 + 16 * Math.cos(a), 8.9, 1.4, 1.5, 0.4, -a);
        }
        box(satin, k * 115, 21, 10, 6, 0.86, 1);
        box(satin, k * 115, -17, 10, 6, 0.86, 1);
      }
      box(satin, 0, -34, 4, 245, 0.75, 1.1, 0.29);
      panel(0.312, 0.691, -0.652, -0.216);
      box(resin, 0, 0, -39, 268, 243, 79, 10.5);
      box(recess, 0, 9, -0.23, 253, 202, 5, 3);
      box(graphite, 0, 106, 0.2, 253, 2, 2, 0.83);
      for (let i = 0; i < 6; i++) {
        const x = (i - 2.5) * 39.9;
        box(dial, x, 85, 3, 36, 32, 5, 2);
        box(resin, x, 85, 6.9, 30.5, 25, 9, 2.03, -0.078);
        if (i === 0 || i === 5) continue;
        label(x, 85, 12.25, 24, 17, () => {
          if (i === 3) {
            line([-6, 4, 0, -5, 6, 4], 1.22, red, true);
            line([-3.5, 2.75, 0, -2.62, 3.5, 2.75], 0.61, "#992411", true);
          } else if (i === 2) {
            line([-6, 4, -6, -3.6, 6, -3.6, 6, 4], 0.9, bright, true);
            for (let j = -1; j < 2; j++) {
              let p = j * 3;
              line([p, 2, p + 0.42, 0.36, p - 0.4, -1.24, p, -2.2], 0.87, bright);
            }
          } else if (i === 1) {
            line([0, -3.3, 3, -3.3, 5, -2, 5, 2, 3, 3.3, 0, 3.3], 1.25, bright, true);
            for (let j = -1; j <= 1; j++) line([-6, j * 2.35 + 1, -1.8, j * 2.35], 1.11, bright);
            line([-3.94, -4, -3.16, 0, -4, 4], 0.75, bright);
          } else text("A/C", 0, 0, 4.85, "#5b2416");
        });
      }
      const group2 = new T2.Group();
      {
        // Pioneer faceplate geometry loaded asynchronously from public/assets/models/pioneer-face.glb
        const faceplatePose = pose.clone();
        const applyFaceplateMaterials = (sceneRoot) => {
          const lit2 = (color, emissive, emissiveIntensity) => finish(color, 0.38, 0.09, { emissive, emissiveIntensity });
          const mats = {
            shell: lit2(1973791, 4469805, 0.078),
            key: lit2(2302755, 7815473, 0.075),
            black: lit2(1052688, 4864049, 0.042),
            gloss: finish(1513241, 0.245, 0.21, { emissive: 3548706, emissiveIntensity: 0.065 }),
            metal: finish(5395284, 0.325, 0.45, { emissive: 10322546, emissiveIntensity: 0.053 }),
            glass: finish(592912, 0.32, 0.11),
            ink: lit2(12631476, 16772832, 0.23),
            warm: lit2(10298649, 16736556, 1.86),
            rim: lit2(6951187, 15274506, 0.41),
            red: lit2(8983051, 16724498, 1.87)
          };
          sceneRoot.traverse((o) => {
            if (!o.isMesh) return;
            const n = o.name || o.parent?.name || "";
            if (n.startsWith("spin")) {
              const grey = [42, 78, 117, 166, 210][+n.slice(-1)] || 117;
              const sm = lit2(grey * 65793, grey * 65793, 0.15);
              sm.metalness = 0.48;
              o.material = sm;
            } else if (mats[n]) {
              o.material = mats[n];
            }
            o.castShadow = true;
            o.receiveShadow = true;
            o.userData.noMerge = true;
          });
        };
        const faceplateReady = loadPioneerFaceGLB(GLTFLoader).then((model) => {
          if (lifetime?.signal?.aborted) return;
          const clone = model.clone(true);
          applyFaceplateMaterials(clone);
          const wrapper = new T2.Group();
          wrapper.applyMatrix4(faceplatePose);
          const inner = new T2.Group();
          inner.position.set(-32, 37, 6);
          inner.add(clone);
          wrapper.add(inner);
          group2.add(wrapper);
          dirty = true;
        }).catch((err) => console.warn("Pioneer GLB load skipped:", err));
        void faceplateReady;
        const screen = document.createElement("canvas");
        screen.width = 1344;
        screen.height = 320;
        const lcd = new T2.CanvasTexture(screen);
        lcd.colorSpace = T2.SRGBColorSpace;
        lcd.anisotropy = 4;
        const face = finish(592397, 0.36, 0.15, { emissive: 16775664, emissiveMap: lcd, emissiveIntensity: 2.52 });
        part(new T2.PlaneGeometry(73.1, 17), face, -7.59, 37.45, 12.86);
        window.pioneer.linkLevel(face);
        window.pioneer.attach(screen, lcd);
      }
      box(resin, 93, 37, 6, 59, 55, 8, 2);
      box(recess, 93, 54, 10.5, 54, 14, 2, 0.8);
      label(93, 54, 11.63, 50, 12, () => text(" 2:14", 0, -0.3, 7.17, "#803218", 1.22));
      const keys = ["HR", "MIN", "TEMP", "RANGE", "SPEED", "DATE", "TIMER", "SET", "MEMO"];
      for (let i = 0; i < 9; i++) {
        const x = 76 + i % 3 * 17, y = 40 - Math.floor(i / 3) * 11;
        box(graphite, x, y, 11.1, 15.4, 9.16, 5.7, 0.84);
        label(x, y, 14, 14.3, 7.7, () => text(keys[i], 0, 0, 3.24, amber2, 0.76));
      }
      box(resin, 0, -33, 3, 245, 80, 5, 2);
      for (const k of [-1, 1]) {
        const x = k * 88, y = -32;
        label(x, y, 5.76, 64, 67, () => {
          for (let i = 0; i <= 12; i++) {
            const a2 = (-125 + 250 * i / 12) * rad, color = k === 1 ? i % 3 === 0 ? bright : dim : i < 4 ? "#4688bc" : i >= 9 ? red : amber2;
            let l = i % 3 === 0 ? 23.67 : 25.89;
            line([Math.sin(a2) * l, -Math.cos(a2) * l, 28.22 * Math.sin(a2), -28.22 * Math.cos(a2)], i % 3 === 0 ? 1.26 : 0.81, color);
            if (k === 1 && i % 3 === 0) text(i / 3, 30.4 * Math.sin(a2), -30.4 * Math.cos(a2), 3.7, amber2);
          }
        });
        cyl(recess, x, y, 7.3, 22, 3.3);
        cyl(satin, x, y, 9.3, 20, 2.1);
        cyl(dial, x, y, 15, 19.53, 10.05);
        cyl(graphite, x, y, 20.36, 18.55, 1.57);
        const a = k === 1 ? 0.44 : -0.72;
        box(resin, x, y, 24.9, 8.6, 34, 9, 2.7, 0, 0, a);
        label(x - 12 * Math.sin(a), y + 12 * Math.cos(a), 29.5, 3.1, 6.3, () => line([0, -2, 0, 2], 1.3, bright), a);
      }
      for (let i = 0; i < 3; i++) {
        const y = -13.6 - 18.7 * i;
        box(recess, -8, y, 6, 80, 5.4, 1.38, 0.68);
        box(graphite, -8, y - 2.6, 6, 80, 0.72, 1.43);
        box(dial, [13, -26, -5][i], y, 12, 9.53, 12.2, 13.4, 1.5);
        label([13, -26, -5][i], y, 18.8, 7.64, 8.27, () => line([0, -2.54, 0, 2.54], 1.37, bright));
        label(44, y, 6.1, 20, 15, () => {
          if (!i) {
            line([-6, -3, 0, -4, 6, -3, 4, 3, -4, 3], 0.89, amber2, true);
            for (let j = -1; j <= 1; j++) line([j * 2, 1.5, j * 2 + 0.6, -1.8], 0.68, amber2);
          } else {
            const d = i === 1 ? 0 : 3;
            line([-5, -d, 1, d, -1.96, d + 0.93, 1, d, -0.31, d - 2.9], 1.1, amber2);
            line([4, -4, 2, -1, 3, 1, 5, 1, 6, 4], 0.9, dim);
          }
        });
      }
      label(0, -64, 6, 91, 7, () => text("AIR CONTROL", 0, 0, 3.66, dim, 1.03));
      box(recess, 0, -95, 2, 240, 40, 6, 1.8);
      box(resin, 0, -96, 5, 235, 35, 7, 1.7);
      box(dial, 0, -84, 10, 108, 5, 9, 1.6);
      box(satin, 0, -82.33, 14.2, 103, 0.72, 0.68);
      texture.needsUpdate = true;
      group2.name = "Ventilation and analogue centre stack";
      cabin2.add(group2);
      for (const [m, b] of arrays) {
        const geo = new T2.BufferGeometry();
        geo.setIndex(b.i);
        geo.setAttribute("position", new T2.Float32BufferAttribute(b.p, 3));
        geo.setAttribute("normal", new T2.Float32BufferAttribute(b.n, 3));
        geo.setAttribute("uv", new T2.Float32BufferAttribute(b.uv, 2));
        const obj = new T2.Mesh(geo, m);
        obj.name = m === symbols ? "Backlit key legends" : "Console moulding";
        obj.castShadow = true;
        obj.receiveShadow = true;
        group2.add(obj);
      }
      return group2;
    }
    function buildArms(THREE, cabin2, matLib) {
      const V2 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), pi = Math.PI, tau = 2 * pi, { sin: sin2, cos: cos2, abs: abs2, pow: pow2, exp: exp2, max: max2, min: min2 } = Math, clamp2 = (t) => max2(0, min2(t, 1)), curve2 = (a, b, x) => {
        const u2 = clamp2((x - a) / (b - a));
        return u2 * u2 * (3 - 2 * u2);
      }, gauss = (x) => exp2(-x * x), powS = (x, d = 0.78) => Math.sign(x) * pow2(abs2(x), d);
      let seed = 93487;
      function noise() {
        seed = 1664525 * seed + 1013904223 >>> 0;
        return seed / 4294967296;
      }
      const texels = new Uint8Array(256 * 256 * 4), nrm = new Uint8Array(texels.length);
      const yarn = new Uint8Array(4096);
      for (let i = 0; i < 4096; i++) yarn[i] = Math.round(75 * noise() + 110);
      seed = 93487;
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        let i = (y * 256 + x) * 4, k = sin2((x + y) * pi / 2) * cos2((x - y) * pi / 4), a = yarn[(y >> 2 << 6) + (x >> 2)] - 147, b = sin2(tau * (x - y) / 8 + sin2(tau * (x + y) / 16)), h2 = 204 + 0.78 * a + 16 * k + 44 * (noise() - 0.5) + 9 * b;
        const dx = 0.5 * k + 0.011 * a, dy = 0.45 * b + 7e-3 * (yarn[((y + 6) % 256 >> 2 << 6) + ((x + 1) % 256 >> 2)] - 147), mag = 126 / Math.hypot(dx, dy, 1);
        nrm[i] = 128 + dx * mag;
        nrm[i + 1] = 128 + dy * mag;
        nrm[i + 2] = 128 + mag;
        nrm[i + 3] = 255;
        texels[i] = texels[i + 1] = texels[i + 2] = h2;
        texels[i + 3] = 255;
      }
      const weave = new THREE.DataTexture(texels, 256, 256);
      weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
      weave.magFilter = THREE.LinearFilter;
      weave.minFilter = THREE.LinearMipmapLinearFilter;
      weave.generateMipmaps = true;
      weave.anisotropy = 4;
      weave.needsUpdate = true;
      const knurl = new THREE.DataTexture(nrm, 256, 256);
      knurl.wrapS = knurl.wrapT = THREE.RepeatWrapping;
      knurl.magFilter = THREE.LinearFilter;
      knurl.minFilter = THREE.LinearMipmapLinearFilter;
      knurl.anisotropy = 4;
      knurl.generateMipmaps = true;
      knurl.needsUpdate = true;
      const fabric = (roughness, detail2) => new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: weave,
        normalMap: knurl,
        normalScale: new THREE.Vector2(detail2, detail2),
        roughness,
        metalness: 0
      });
      const gloveMat = fabric(0.72, 0.37), coatMat = fabric(0.7, 0.44);
      let verts = [], open = [], colors = [], uvs = [], index = [];
      function patch(m, n, surface, tone, flip = false, stretch = [2, 2], morph = false) {
        const base = verts.length / 3, col = new THREE.Color();
        for (let i = 0; i <= m; i++) {
          const u2 = i / m;
          for (let j = 0; j <= n; j++) {
            const v = j / n, a = surface(u2, v, 0), b = morph ? surface(u2, v, 1) : a;
            verts.push(a.x / 1e3, a.y / 1e3, a.z / 1e3);
            open.push(b.x / 1e3, b.y / 1e3, b.z / 1e3);
            const ink = typeof tone === "function" ? tone(u2, v) : tone;
            if (Array.isArray(ink)) col.setHex(ink[0]).multiplyScalar(ink[1]);
            else col.setHex(ink);
            colors.push(col.r, col.g, col.b);
            uvs.push(u2 * stretch[0], v * stretch[1]);
            if (i < m && j < n) {
              let k = base + i * (n + 1) + j, l = k + n + 1;
              if (flip) index.push(k, k + 1, l, l, k + 1, l + 1);
              else index.push(k, l, k + 1, l, l + 1, k + 1);
            }
          }
        }
      }
      function highGrip(x, y, z) {
        let f = curve2(0.01, 0.087, z), a = f * 1.04, c = cos2(a), s = sin2(a);
        return V2(
          0.013 + (x - 0.013) * c - (z - 0.016) * s,
          y + 0.024 * curve2(0.05, 0.101, z),
          0.016 + (z - 0.016) * c + (x - 0.013) * s + 7e-3 * f
        );
      }
      function finish(hasPose = false) {
        const g = new THREE.BufferGeometry(), attr = (a, m = 3) => new THREE.Float32BufferAttribute(a, m);
        g.setIndex(index);
        g.setAttribute("position", attr(verts));
        g.setAttribute("color", attr(colors));
        g.setAttribute("uv", attr(uvs, 2));
        g.computeVertexNormals();
        if (hasPose) {
          const shape = new THREE.BufferGeometry();
          shape.setIndex(g.index);
          shape.setAttribute("position", attr(open));
          shape.computeVertexNormals();
          const upper = new THREE.BufferGeometry(), top = new Float32Array(verts.length);
          for (let j = 0; j < verts.length; j += 3) highGrip(verts[j], verts[j + 1], verts[j + 2]).toArray(top, j);
          upper.setIndex(g.index);
          upper.setAttribute("position", attr(top));
          upper.computeVertexNormals();
          g.morphAttributes.position = [shape.attributes.position, upper.attributes.position];
          g.morphAttributes.normal = [shape.attributes.normal, upper.attributes.normal];
        }
        verts = [];
        open = [];
        colors = [];
        uvs = [];
        index = [];
        return g;
      }
      function sample(rows, t) {
        const z = clamp2(t) * (rows.length - 1), k = Math.min(Math.floor(z), rows.length - 2), b = z - k;
        const c = rows[k], d = rows[k + 1], a = rows[max2(k - 1, 0)], e2 = rows[min2(k + 2, rows.length - 1)];
        return c.map((q, i) => q + 0.5 * b * (d[i] - a[i] + b * (2 * a[i] - 5 * q + 4 * d[i] - e2[i] + b * (3 * (q - d[i]) + e2[i] - a[i]))));
      }
      const hand = [
        [1, -65, 111, 32, 1, 1, 0, 22, 21],
        [1, -56, 99, 32, 0, -1, 0, 22, 20],
        [2, -45, 85, 32, 0, -2, 0, 21, 19],
        [4, -35, 72, 31, 0, -4, 0, 21, 22],
        [4, -25, 59, 33, 0, -5, -1, 25, 20],
        [4, -15, 47, 32, 0, -5, -2, 30, 19],
        [5, -6, 37, 31, 0, -5, -4, 37, 15],
        [11, 0, 27, 25, 0, -7, -5, 42, 11],
        [19, 1, 17, 15, 0, -7, -2, 42, 5],
        [22, 1, 10, 11, 0, -4, -2, 39, 2],
        [25, 1, 7, 7, 0, -2, -2, 34, 2],
        [26, 1, 5, 0.15, 0, 0, 0, 0.3, 0]
      ];
      function back(u2, v, lift = 0) {
        const p = sample(hand, u2), theta = tau * v, X = powS(cos2(theta), 0.78), Y = powS(sin2(theta), 0.78), fold = 1 + 0.033 * gauss((u2 - 0.255) / 0.108) * sin2(124 * u2 + 2.7 * X + sin2(5 * theta)) + 0.018 * gauss((u2 - 0.56) / 0.15) * sin2(24 * u2 + 4 * theta) + 0.024 * gauss((u2 - 0.73) / 0.14) * cos2(12 * Y);
        let r = fold + lift / 27;
        return V2(p[0] + r * (X * p[3] + Y * p[6]), p[1] + (curve2(0.065, 0.7, u2) * 14 - 9) + r * (X * p[4] + Y * p[7]), p[2] + r * (X * p[5] + Y * p[8]));
      }
      patch(48, 40, (u2, v) => back(u2, v), (u2, v) => {
        const trim = 0.353 + 0.041 * sin2(tau * v + 0.4), wrap = 0.19 + 0.02 * cos2(tau * v);
        let shade = u2 < wrap ? 2105638 : u2 < trim ? 1579293 : v > 0.48 && v < 0.92 ? 1381914 : u2 > 0.715 ? 2171687 : 3421498;
        return [shade, 0.71 + 0.24 * sin2(u2 * pi) + 0.08 * cos2(4 * pi * v)];
      }, false, [1.15, 2]);
      function stripe(pts, width, color, lift = 0.52, steps = 10) {
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1], dx = (b[0] - a[0]) * 159, dy = (b[1] - a[1]) * 178, r = width / Math.max(1e-3, Math.hypot(dx, dy));
          patch(steps, 3, (u2, v) => {
            let t = u2 * (1 + 0.58 * r) - 0.29 * r, z = (v - 0.5) * r;
            return back(a[0] + (b[0] - a[0]) * t - z * dy / 159, a[1] + (b[1] - a[1]) * t + z * dx / 178, lift + 0.28 * sin2(pi * v));
          }, color, false, [0.33, 0.06]);
        }
      }
      const ivory = 15722972, putty = 13025718;
      stripe([[0.105, -0.075], [0.111, 0.178], [0.145, 0.211], [0.148, 0.32]], 3.8, ivory, 0.82, 20);
      stripe([[0.175, -0.06], [0.173, 0.25], [0.192, 0.38]], 1, 5461079, 0.7, 24);
      stripe([[0.372, -0.09], [0.374, 0.087], [0.409, 0.158], [0.407, 0.303], [0.375, 0.388]], 2.8, ivory, 0.56, 19);
      stripe([[0.645, -0.037], [0.651, 0.1], [0.641, 0.156], [0.655, 0.258], [0.647, 0.413]], 1.5, putty, 0.8, 20);
      stripe([[0.731, 0.057], [0.749, 0.171], [0.75, 0.243], [0.721, 0.379]], 0.96, putty, 0.85, 16);
      stripe([[0.412, 0.324], [0.555, 0.355], [0.645, 0.388]], 1, 9605520);
      for (let i = 0; i < 18; i++) {
        let u2 = 0.426 + 0.014 * i;
        stripe([[u2, 0.325 + (u2 - 0.426) * 0.24], [u2 + 8e-3, 0.327 + (u2 - 0.426) * 0.24]], 0.56, 8749691, 0.77, 2);
      }
      patch(12, 48, (u2, v) => {
        let f = (v - 0.5) * 0.8 + 0.27;
        return back(
          0.145 + u2 * 0.124 + 0.014 * sin2(tau * f + 0.7),
          f,
          0.45 + 1.6 * curve2(0, 0.1, u2) * curve2(1, 0.9, u2) + 0.21 * cos2(14 * pi * u2)
        );
      }, (u2, v) => [u2 < 0.1 || u2 > 0.9 ? 1052950 : 2105638, 1 + 0.145 * cos2(14 * pi * u2)], false, [0.42, 1.3]);
      stripe([[0.225, 0.083], [0.224, 0.109], [0.204, 0.12], [0.197, 0.215], [0.197, 0.299]], 3.8, ivory, 3, 14);
      stripe([[0.249, 0.108], [0.241, 0.207], [0.242, 0.326]], 0.79, 6579296, 3, 17);
      for (let i = 0; i < 17; i++) {
        let v = 0.094 + i * 0.018;
        stripe([[0.178, v], [0.178, v + 7e-3]], 0.78, 6644839, 2.65, 2);
      }
      for (const yy of [0.27, 0.293, 0.311]) {
        stripe([[yy, 0.015], [yy + 0.012, 0.097], [yy, 0.19], [yy + 0.015, 0.27], [yy + 6e-3, 0.385]], 2.25, 1710879, 0.75, 9);
      }
      stripe([[0.729, 0.166], [0.765, 0.204], [0.787, 0.284], [0.824, 0.324]], 1.62, putty, 0.86);
      const mark = [[0.452, 0.205], [0.538, 0.173], [0.575, 0.066], [0.581, 0.165], [0.673, 0.22], [0.56, 0.216], [0.516, 0.264], [0.513, 0.212], [0.452, 0.205]];
      stripe(mark.map(([u2, v]) => [0.519 + 0.9 * (u2 - 0.544), 0.246 + 1.2 * (v - 0.183)]), 2.65, ivory, 1.32, 12);
      stripe([[0.444, 0.207], [0.488, 0.153], [0.514, 0.089]], 1.9, putty, 1.16);
      stripe([[0.424, 0.168], [0.468, 0.136]], 1.8, putty, 1.16);
      function finger(closed, released, isThumb, ordinal) {
        const ring = (u2, v, o) => {
          const rows = o ? released : closed, p = sample(rows, u2), a = sample(rows, u2 - 2e-3), b = sample(rows, u2 + 2e-3), t = V2(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), x = V2().crossVectors(t, isThumb ? V2(-1, 0, 0) : V2(0, 1, 0)).normalize(), y = V2().crossVectors(x, t), q = tau * v, f = 1 - 0.056 * gauss((u2 - 0.33) / 0.07) * cos2(130 * u2 + q) - 0.055 * gauss((u2 - 0.62) / 0.074) * cos2(140 * u2 - q), r = p[3] * f;
          return V2(p[0], p[1], p[2]).addScaledVector(x, powS(cos2(q), 0.91) * r * 1.03).addScaledVector(y, powS(sin2(q), 0.91) * r);
        };
        patch(29, 18, ring, (u2, v) => [
          v > 0.51 && v < 0.83 ? 2368809 : isThumb ? 3289652 : 2763568,
          (0.87 + 0.12 * cos2(tau * v)) * (1 - 0.23 * gauss((u2 - 0.326) / 0.028) - 0.33 * gauss((u2 - 0.612) / 0.025))
        ], false, [0.83, 0.56], true);
        for (const angle of isThumb ? [0.105, 0.69] : [0.16, 0.83]) {
          patch(24, 2, (u2, v, o) => {
            let s = 0.16 + 0.72 * u2, w2 = angle + 0.015 * (v - 0.5);
            const p = ring(s, w2, o), c = sample(o ? released : closed, s);
            return p.lerp(V2(c[0], c[1], c[2]), -0.046);
          }, ordinal === 0 && angle === 0.16 ? putty : isThumb ? 8684166 : 5526608, false, [0.61, 0.01], true);
        }
      }
      [32, 11, -10, -29].forEach((y, i) => {
        const d = -y * y / 356, r = [10.9, 11.3, 10.45, 9.3][i], k = [0, 2, -1, -7][i], l = i * 0.65;
        const base = [13 + d, y, 27 + l, 11.5], joint = [24 + d, y, 16 + l, r * 1.05];
        finger(
          [
            base,
            joint,
            [28 + d, y, 4, r],
            [27 + d, y, -10, r * 0.97],
            [19 + d, y, -21 - k * 0.24, r],
            [6 + d - k, y, -27, r * 0.93],
            [-7 + d - k, y + 1, -25, r * 0.87],
            [-13 + d - k, y + 1, -22, r * 0.65],
            [-16 + d - k, y + 1, -19, 0.3]
          ],
          [
            base,
            [26 + d, y, 18 + l, r * 1.05],
            [37 + d, y * 1.037, 8 + l, r],
            [47 + d, y * 1.08, -1 + l, r * 0.98],
            [53 + d, y * 1.097, -13 + l, r],
            [54 + d, y * 1.12, -26 - k, r * 0.93],
            [50 + d, y * 1.15, -37 - k, r * 0.87],
            [46 + d, y * 1.15, -43 - k, r * 0.63],
            [42 + d, y * 1.15, -45 - k, 0.3]
          ],
          false,
          i
        );
      });
      const heel = [-5, -24, 57, 15], root = [-13, -8, 46, 16.9];
      finger(
        [heel, root, [-20, 8, 32, 16.9], [-26, 21, 24, 15.4], [-32, 32, 16, 14], [-36, 41, 9, 13.2], [-37, 47, 3, 10], [-37, 50, -2, 0.4]],
        [heel, root, [-27, 4, 38, 15.6], [-37, 18, 32, 14], [-44, 32, 25, 12.7], [-48, 45, 19, 12], [-48, 51, 17, 9], [-48, 55, 15, 0.4]],
        true,
        4
      );
      const glove = finish(true);
      function sleevePattern(side) {
        const folds = [];
        for (let i = 0; i < 8; i++) {
          const length = 49 + 41 * i + noise() * 12;
          folds.push([length, 12 + 24 * noise(), (i % 2 ? 1 : -1) * side * (0.29 + noise() * 0.78), 5 + noise() * 6, 4.5 + noise() * 5]);
        }
        function coat(u2, v, out = 0, paint = false) {
          const theta = tau * v, z = 430 * u2, arm = curve2(9, 43, z), bicep = curve2(32, 240, z);
          let r = 35 + arm * 10 + bicep * 11 + 2.6 * sin2(3 * theta + 0.021 * z) * arm;
          let wrinkle = 0;
          for (let i = 0; i < folds.length; i++) {
            const [dist, slant, axis, breadth, depth] = folds[i], th = theta + axis;
            const w2 = (z - dist - slant * sin2(th) - 4 * sin2(3 * theta + axis)) / breadth;
            wrinkle += depth * (0.43 + 0.49 * cos2(th - 1.6 * i)) * (gauss(w2 + 0.98) - 1.4 * gauss(w2) + 0.5 * gauss(w2 - 1.33));
          }
          wrinkle = arm * (wrinkle + 1.3 * sin2(7 * theta + 0.048 * z) + 1.4 * cos2(11 * theta - 0.024 * z) + 1.1 * sin2(3 * theta - 0.15 * z) + 0.61 * sin2(8 * theta + 0.27 * z) + 0.63 * sin2(5 * theta - 0.23 * z));
          const seam = abs2(sin2(theta - 0.14 - 0.2 * sin2(3 * u2)));
          r += wrinkle + 1.9 * gauss((z - 5) / 2.4) - 1.8 * gauss((z - 15) / 1.8) + 2.4 * gauss((z - 23) / 2.6) - 2.95 * gauss(seam / 0.052) + 1.4 * gauss((seam - 0.071) / 0.023) + out;
          if (paint) return [
            z < 19 ? 1644828 : seam < 0.048 ? 1052949 : 1710878,
            (0.91 + 0.026 * wrinkle + 0.065 * cos2(5 * theta + side)) * (0.62 + 0.38 * curve2(0, 34, z))
          ];
          return V2(r * cos2(theta), r * sin2(theta) * 0.96, z);
        }
        patch(103, 48, (u2, v) => coat(u2, v), (u2, v) => coat(u2, v, 0, true), true, [4, 3.8]);
        patch(3, 48, (u2, v) => coat(0, v, -15 * (1 - u2)), 1184277, true);
        for (let j = 0; j < 2; j++) {
          patch(
            65,
            2,
            (u2, v) => coat(u2, 0.5 * j + (0.24 + 0.2 * sin2(3 * u2) + 0.011 * (v - 0.5)) / tau, 0.62),
            (u2) => u2 < 0.07 ? 1316121 : 3750462,
            true,
            [3, 0.06]
          );
        }
        return finish();
      }
      const arms = [-1, 1].map((side) => {
        const hand2 = new THREE.Mesh(glove, gloveMat), jacket = new THREE.Mesh(sleevePattern(side), coatMat);
        hand2.name = (side > 0 ? "Right" : "Left") + " glove";
        jacket.name = (side > 0 ? "Right" : "Left") + " jacket sleeve";
        hand2.scale.x = side;
        cabin2.add(hand2, jacket);
        return { hand: hand2, jacket, side };
      });
      const raisedWrist = highGrip(1e-3, -0.06, 0.095), wheelAxis = V2(0, 0, 1), wrist = V2(), shoulder = V2(), delta = V2(), hinge = V2(), point = V2(), e = V2(), dir = V2(), qx = new THREE.Quaternion(), gearQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.22, 0.04, 0.18, "YXZ"));
      const leverQ = new THREE.Quaternion(), leverAxes = new THREE.Euler();
      function updateArms(progress, angle, hub, knob, state, brakeHandle, leverAngle) {
        const motion = state.gripMotion, reach = state.hbReach;
        leverQ.setFromEuler(leverAxes.set(leverAngle - pi * 0.5, -0.33, 0.06, "XYZ"));
        const change = curve2(0, 0.33, progress) * (1 - curve2(0.67, 1, progress));
        for (const { hand: hand2, jacket, side } of arms) {
          const pose = gripPose(angle, side, motion);
          const oneHand = side < 0 ? curve2(0, 1, state.leftHold ?? max2(reach, change)) : 0;
          const turn = pose.pitch + (state.leftGrip - pose.pitch) * oneHand;
          const release = pose.release * (1 - oneHand);
          const theta = turn * side, sh = side > 0 ? change : 0, flight = 4 * sh * (1 - sh);
          const reachR = side > 0 ? reach : 0, pass = 4 * reachR * (1 - reachR);
          const grip = 0.178 + 0.022 * release;
          hand2.position.set(side * grip * cos2(theta), side * grip * sin2(theta), 0.044 * release);
          hand2.position.applyQuaternion(hub.quaternion).add(hub.position);
          qx.setFromAxisAngle(wheelAxis, theta);
          hand2.quaternion.copy(hub.quaternion).multiply(qx);
          if (sh > 0) {
            point.copy(knob);
            point.y += 0.021;
            hand2.position.lerp(point, sh);
            hand2.position.z += 0.058 * flight;
            hand2.position.y += 0.032 * flight;
            hand2.position.x += 0.014 * flight;
            hand2.quaternion.slerp(gearQ, sh);
          }
          if (reachR > 0) {
            hand2.position.lerp(brakeHandle, reachR);
            hand2.position.z += 0.049 * pass;
            hand2.position.y += 0.045 * pass;
            hand2.position.x += 0.048 * pass;
            hand2.quaternion.slerp(leverQ, reachR);
          }
          const feed = angle * side < 0 ? 0.17 * motion * curve2(0.6, 1.2, -side * angle) * (1 - curve2(2.24, 2.8, -side * angle)) * (1 - oneHand) : 0;
          hand2.morphTargetInfluences[0] = min2(1, ((0.89 * release + feed) * (1 - sh) + 0.94 * flight + 0.13 * sh) * (1 - reachR) + 0.91 * pass);
          const flex = curve2(0.13, 1.71, turn) * (1 - sh) * (1 - reachR);
          hand2.morphTargetInfluences[1] = flex;
          wrist.set(1e-3, -0.06, 0.095).lerp(raisedWrist, flex);
          wrist.x *= side;
          wrist.applyQuaternion(hand2.quaternion).add(hand2.position);
          shoulder.set(hub.position.x + side * 0.215, 0.868 + 0.01 * driverCamera.y, 0.035 - 0.01 * driverCamera.forward);
          delta.subVectors(shoulder, wrist);
          const d = max2(0.012, delta.length()), lower = 0.296, upper = 0.309, along = (d * d + lower * lower - upper * upper) / (2 * d), bend = Math.sqrt(max2(2e-4, lower * lower - along * along));
          delta.multiplyScalar(1 / d);
          const tucked = curve2(0, 9, driverCamera.forward) * (0.46 + 0.54 * curve2(-3, 7, driverCamera.y));
          hinge.set(side < 0 ? -0.165 + 0.065 * tucked : 0.28, -1, 0.19);
          hinge.addScaledVector(delta, -hinge.dot(delta)).normalize();
          e.copy(wrist).addScaledVector(delta, along).addScaledVector(hinge, bend);
          dir.subVectors(e, wrist).normalize();
          jacket.position.copy(wrist).addScaledVector(dir, -9e-3);
          jacket.quaternion.setFromUnitVectors(wheelAxis, dir);
        }
      }
      updateArms.parts = arms.flatMap(({ hand: hand2, jacket }) => [hand2, jacket]);
      return updateArms;
    }
    const raceHash = launch?.fragment ?? location.hash;
    const endless = raceHash !== "#sprint";
    const lastLantern = endless;
    const seedParam = /^#rally=([0-9a-f]{8})$/i.exec(raceHash);
    const rallySeed = seedParam ? parseInt(seedParam[1], 16) : crypto.getRandomValues(new Uint32Array(1))[0];
    const rallyCode = rallySeed.toString(16).padStart(8, "0").toUpperCase();
    if (endless && !seedParam) try {
      history.replaceState(null, "", "#rally=" + rallyCode);
    } catch {
    }
    const rally = endless ? (() => {
      const L = 720, D = 734, cache = /* @__PURE__ */ new Map();
      let hot = null;
      const n = 4 * L + 1;
      const fixed = new Float64Array(n), swing = new Float64Array(n), dyz = new Float64Array(n);
      function noise(i, k) {
        let h2 = (rallySeed ^ Math.imul(i, 2654435761) ^ Math.imul(k, 1663821227)) >>> 0;
        h2 = Math.imul(h2 ^ h2 >>> 16, 2146121005);
        h2 = Math.imul(h2 ^ h2 >>> 15, 2221713035);
        return ((h2 ^ h2 >>> 16) >>> 0) / 4294967296;
      }
      const edgeX = (i) => i ? noise(i, 8) * 24 - 12 : -6, edgeY = (i) => i ? noise(i, 9) * 12 - 6 : 0;
      const index = (s) => max(0, Math.floor(s / L));
      const meadow = (i) => i === 1 || i >= 3 && i % 3 === Math.floor(noise(Math.floor(i / 3), 5) * 3);
      function runout(i) {
        if (i % 5 !== 2 + Math.floor(noise(Math.floor(i / 5), 18) * 3)) return 0;
        return 125 + noise(i, 19) * 75;
      }
      function longHill(i) {
        return i % 2 === Math.floor(noise(Math.floor(i / 2), 91) * 2);
      }
      function straightAt(id, span) {
        const chance = noise(id, 92);
        const shift = chance < 0.2 ? -0.5 : chance < 0.2 + 1 / 7 ? 1.5 : 0;
        return { id, centre: id * L, span, shift };
      }
      function straightShift(s, p) {
        if (!p || !p.shift) return 0;
        const d = s - p.centre;
        const margin = d < 0 ? p.span + d - 26 : p.span - d - 8;
        if (margin <= 0) return 0;
        return p.shift * (margin >= 48 ? 1 : contour(margin / 48));
      }
      function build(i) {
        let k = 30;
        const rand = () => noise(i, k++), start = i * L, base = i * D, x0 = edgeX(i), y0 = edgeY(i);
        const approach = runout(i), departure = runout(i + 1);
        const straight = approach ? straightAt(i, approach) : departure ? straightAt(i + 1, departure) : null;
        let count = approach || departure ? 5 : 5 + Math.floor(rand() * 3);
        const first = approach || 34 + rand() * 19, last = L - (departure || 15 + rand() * 22);
        let side = rand() < 0.5 ? 1 : -1;
        const turns = [], heights = [[start, y0]];
        const gaps = Array.from({ length: count - 1 }, () => 10 + rand() ** 2 * 56);
        const lengths = Array.from({ length: count }, () => 0.65 + rand() * 0.65);
        if (approach) lengths[0] = 2.15;
        const sum = (a) => a.reduce((x2, y) => x2 + y, 0);
        const allowed = last - first - count * 60;
        const gapScale = min(1, (allowed - 10 * gaps.length) / (sum(gaps) - 10 * gaps.length));
        for (let j = 0; j < gaps.length; j++) gaps[j] = 10 + (gaps[j] - 10) * gapScale;
        const spare = last - first - sum(gaps) - count * 58;
        const f = spare / sum(lengths);
        let pos = start + first;
        for (let j = 0; j < count; j++) {
          const a = pos, b = pos + 58 + f * lengths[j];
          turns.push({ a, b, k: j === count - 1 ? 0 : side * (0.66 + 0.48 * rand()), bank: rand() });
          side *= -1;
          pos = b + (gaps[j] || 0);
        }
        if (count >= 6 && rand() < 0.52) {
          const j = 1 + Math.floor(rand() * (count - 4));
          turns[j].k = 0.34 * turns[j - 1].k;
          for (let q = j + 1; q < count - 1; q++) turns[q].k *= -1;
        }
        const elevationSign = rand() < 0.5 ? -1 : 1;
        for (let j = 1; j <= 2; j++) heights.push([
          start + L * j / 3 + rand() * 64 - 32,
          (j === 1 ? 1 : -1) * elevationSign * (2.8 + rand() * 4.6)
        ]);
        heights.push([start + L, edgeY(i + 1)]);
        let hill = null;
        if (longHill(i)) {
          const y1 = edgeY(i + 1), peak = 0.5 * (y0 + y1) + 20 + noise(i, 93) * 4;
          const a = sqrt(peak - y0), b = sqrt(peak - y1);
          const summit = start + L * a / (a + b);
          hill = { start, end: start + L, summit, y0, y1, peak, up: 1 / (summit - start), down: 1 / (start + L - summit) };
        }
        const quiet = lastLantern && base >= 27300 && base + D <= 30300;
        if (quiet) {
          const len = last - first, a = start + first, b = start + last;
          const left = len * (0.14 + 0.035 * noise(i, 111)), right = len * (0.14 + 0.035 * noise(i, 112));
          const middle = a + len * (0.46 + 0.08 * noise(i, 113)), half = len * (0.14 + 0.025 * noise(i, 114));
          const sign2 = Math.sign(turns[0].k);
          turns.splice(
            0,
            turns.length,
            { a, b: a + left, k: sign2, bank: turns[0].bank },
            { a: middle - half, b: middle + half, k: -sign2, bank: turns[1].bank },
            { a: b - right, b, k: 0, bank: turns[2].bank }
          );
          count = turns.length;
        }
        const group2 = 69 + 4 * Math.floor((i - 69) / 4);
        const woodBend = lastLantern && (i === 67 || i >= 69 && i <= 80 && i === group2 + Math.floor(3 * noise(group2, 117)));
        if (woodBend) {
          let add = function(len, k2, space) {
            const j = turns.length;
            turns.push({ a: line, b: line + len, k: dir * k2, bank: bank[j] });
            line += len + space;
          };
          const dir = -Math.sign(turns[0].k);
          const span = last - first;
          const a = 68 + 9 * noise(i, 119), b = 70 + 9 * noise(i, 120);
          const c = 89 + 11 * noise(i, 121), d = 84 + 11 * noise(i, 122);
          const e = 64 + 9 * noise(i, 123);
          const link = 13 + 5 * noise(i, 124), gap = 16 + 8 * noise(i, 125);
          const fit = Math.min(1, (span - c - d - 2 * link - gap - 58) / (a + b + e));
          const room2 = span - ((a + b + e) * fit + c + d + 2 * link + gap);
          const pause = room2 * (0.39 + 0.19 * noise(i, 126));
          const entry = (room2 - pause) * (0.67 + 0.24 * noise(i, 127));
          const bank = turns.map((t) => t.bank);
          let line = start + first + entry;
          turns.length = 0;
          const early = 0.56 + 0.1 * noise(i, 128), late = 0.58 + 0.13 * noise(i, 129);
          if (i !== 67 && noise(i, 130) > 0.5) {
            add(e * fit, -late, link);
            add(d, 1.07, gap);
            add(c, -1, link);
            add(b * fit, -early, pause);
            add(a * fit, 0, 0);
          } else {
            add(a * fit, early, pause);
            add(b * fit, 1, link);
            add(c, -1.07, gap);
            add(d, late, link);
            add(e * fit, 0, 0);
          }
          count = turns.length;
        }
        let norm = 0, area2 = 0;
        for (let j = 0; j < count - 1; j++) {
          const p = turns[j], q = turns[j + 1], w2 = (q.a + q.b - p.a - p.b) * 0.5;
          norm += w2;
          area2 += w2 * p.k;
        }
        const bias = (edgeX(i + 1) - x0) / norm;
        function scale(t) {
          let prev = 0, x2 = x0, end = start;
          for (let j = 0; j < count; j++) {
            const b = turns[j];
            b.x = x2 + prev * (b.a - end);
            b.prev = prev;
            b.slope = j === count - 1 ? 0 : bias + t * (b.k - area2 / norm);
            b.delta = b.slope - prev;
            x2 = b.x + (b.b - b.a) * 0.5 * (prev + b.slope);
            prev = b.slope;
            end = b.b;
          }
        }
        const elev = (s, grade) => {
          if (hill) {
            const up = s <= hill.summit, inv = up ? hill.up : hill.down;
            const t2 = sat((up ? s - start : hill.end - s) * inv), base2 = up ? y0 : hill.y1;
            if (grade) return (up ? 1 : -1) * inv * (hill.peak - base2) * 4 * t2 * t2 * (1 - t2) * (6 - 5 * t2);
            return base2 + (hill.peak - base2) * t2 * t2 * t2 * (8 + t2 * (-11 + 4 * t2));
          }
          let j = s < heights[1][0] ? 0 : s < heights[2][0] ? 1 : 2;
          const a = heights[j], b = heights[j + 1], l = b[0] - a[0], t = sat((s - a[0]) / l);
          return grade ? (b[1] - a[1]) * 30 * t * t * (1 - t) * (1 - t) / l : mix(a[1], b[1], contour(t));
        };
        const x = (s, slope) => {
          for (const b of turns) {
            if (s <= b.a) return slope ? b.prev : b.x + (s - b.a) * b.prev;
            if (s < b.b) {
              const l = b.b - b.a, u2 = (s - b.a) / l;
              return slope ? b.prev + 0.5 * b.delta * (1 - cos(PI * u2)) : b.x + b.prev * (s - b.a) + 0.5 * b.delta * l * (u2 - sin(PI * u2) / PI);
            }
          }
          return slope ? 0 : edgeX(i + 1);
        };
        const arc = new Float64Array(n);
        scale(0);
        let prevX = x0, prevY = y0;
        for (let j = 1; j < n; j++) {
          const s = start + 0.25 * j, px2 = x(s), py2 = elev(s);
          fixed[j] = px2 - prevX;
          dyz[j] = 0.0625 + (py2 - prevY) ** 2;
          prevY = py2;
          prevX = px2;
        }
        scale(1);
        prevX = x0;
        for (let j = 1; j < n; j++) {
          const px2 = x(start + 0.25 * j);
          swing[j] = px2 - prevX - fixed[j];
          prevX = px2;
        }
        let amp = 0.3;
        for (let iter = 0; iter < 8; iter++) {
          let d = 0, g = 0;
          for (let j = 1; j < n; j++) {
            const dx = fixed[j] + amp * swing[j], v = sqrt(dyz[j] + dx * dx);
            d += v;
            g += dx * swing[j] / v;
            arc[j] = d;
          }
          if (abs(d - D) < 1e-9) break;
          amp += (D - d) / g;
        }
        scale(amp);
        arc[n - 1] = D;
        function metres(s) {
          const u2 = min(n - 1, max(0, (s - start) * 4)), j = min(n - 2, Math.floor(u2));
          return base + mix(arc[j], arc[j + 1], u2 - j);
        }
        function station(m) {
          const q = m - base;
          let a = 0, b = n - 1;
          while (a + 1 < b) {
            const j = a + b >> 1;
            if (arc[j] < q) a = j;
            else b = j;
          }
          return start + 0.25 * (a + (q - arc[a]) / (arc[b] - arc[a]));
        }
        for (let j = 0; j < count; j++) {
          const p = turns[j], radius = 2 * (p.b - p.a) * (1 + ((p.prev + p.slope) * 0.5) ** 2) ** 1.5 / (PI * abs(p.delta));
          p.afterStraight = j === 0 && approach > 0;
          p.tight = radius <= 100;
          p.outside = -Math.sign(p.delta);
          p.direction = -p.outside;
          p.start = metres(p.a);
          p.end = metres(p.b);
          p.length = p.end - p.start;
          p.until = min(p.end + 25, j < count - 1 ? metres(turns[j + 1].a) : base + D);
          p.apex = Math.round(metres((p.a + p.b) * 0.5));
          p.speed = Math.round(max(50, min(100, 6.6 * sqrt(radius))) / 5) * 5;
          p.note = [p.apex, p.end, p.direction, p.speed];
          p.tilt = p.bank < 0.34 && !p.tight ? 0 : p.outside * (0.035 + 0.06 * p.bank);
        }
        const glade = !quiet && meadow(i) ? { centre: start + 310 + rand() * 100, span: 100 + rand() * 68, phase: rand() * 6 } : null;
        const opening = !glade && (quiet ? base <= 28800 && base + D > 28800 : noise(i, 94) < 0.43) ? {
          side: noise(i, 95) < 0.5 ? -1 : 1,
          centre: start + 160 + noise(i, 96) * 400,
          span: 40 + 35 * noise(i, 97),
          phase: noise(i, 98) * PI * 2
        } : null;
        return { i, x, elev, turns, metres, station, glade, opening, straight, hill };
      }
      function get(i) {
        if (hot && hot.i === i) return hot;
        let v = cache.get(i);
        if (!v) {
          v = build(i);
          if (cache.size >= 8) cache.delete(cache.keys().next().value);
          cache.set(i, v);
        }
        return hot = v;
      }
      const at = (s) => get(index(s));
      function bendsBetween(lo, hi) {
        const out = [];
        for (let i = index(lo); i <= index(hi); i++) for (const p of get(i).turns) if (p.b >= lo && p.a <= hi) out.push(p);
        return out;
      }
      return {
        x: (s, slope = false) => at(s).x(s, slope),
        profile: (s, grade) => at(s).elev(s, grade),
        dist: (s) => s <= 0 ? s : at(s).metres(s),
        station: (m) => m <= 0 ? m : get(Math.floor(m / D)).station(m),
        bendsBetween,
        sector: at,
        // A training jump must not build the intervening kilometres. Resolve
        // just the address, then construct the selected sector on demand.
        // Choose an existing run-out that begins on a descent. Skip
        // unsuitable sectors without generating their geometry or changing the road.
        fastEntry() {
          for (let i = 1; i < 2048; i++) {
            const span = runout(i);
            if (span < 185 || !longHill(i - 1) || longHill(i)) continue;
            const s = i * L, from = s - span + 1, to = s + span;
            const a = get(i - 1).elev(from), b = get(i).elev(to);
            if (a - b > 12 && b <= edgeY(i) + 1.5) return Math.ceil(get(i - 1).metres(from));
          }
          return null;
        },
        practiceSite(kind) {
          for (let i = 0; i < 2048; i++) {
            if (kind === "crest" && longHill(i)) return get(i).hill.summit - 180;
            if (kind === "opening" && !meadow(i) && noise(i, 94) < 0.43) {
              const p = get(i).opening;
              if (!p) continue;
              return p.centre - p.span - 36;
            }
            if (kind === "narrow" || kind === "wide") {
              const span = runout(i);
              if (!span) continue;
              const p = straightAt(i, span);
              if (kind === "narrow" ? p.shift < 0 : p.shift > 0) return p.centre - span + 2;
            }
          }
          return null;
        },
        width: (s) => straightShift(s, at(s).straight),
        note(m) {
          let i = max(0, Math.floor(m / D));
          for (const p of get(i).turns) if (m < p.end - 4) return p.note;
          return get(i + 1).turns[0].note;
        },
        practice() {
          const p = get(1).glade;
          return Math.floor(get(1).metres(p.centre - p.span - 83));
        },
        bank(s) {
          for (const b of at(s).turns) {
            if (s <= b.a - 5) break;
            if (s < b.b + 5) {
              const t = (s - b.a + 5) / (b.b - b.a + 10);
              return b.tilt * contour(min(1, t / 0.48, (1 - t) / 0.41));
            }
          }
          return 0;
        },
        glade(s, side) {
          const sector = at(s), g = sector.glade;
          if (!g) {
            const p = sector.opening;
            if (!p || side !== p.side) return 0;
            const d = s - p.centre, margin = p.span - abs(d);
            if (margin <= 0) return 0;
            return contour(min(1, margin / (p.span * 0.48))) * (9.48 + 0.38 * sin(d * 0.13 + p.phase) + 0.21 * cos(d * 0.28));
          }
          const q = s - g.centre, fall = contour(sat((g.span + 105 - abs(q + side * 13)) / 105));
          return fall * (27 + 6 * sin(q * 0.035 + side + g.phase) + 3 * cos(0.07 * q - side) + 1.2 * sin(q * 0.16));
        }
      };
    })() : null;
    const lanternWaveStart = 48300;
    const lanternArc = { value: new three_module_exports.Vector4(0, 0, 0, 0) };
    const LANTERN_VERTEX = lastLantern ? (
      /* glsl */
      `
uniform vec4 lanternArc;
vec3 lanternProject(vec3 p){
 float d=-p.z-lanternArc.x;
 if(d<=0.||lanternArc.w<=0.)return p;
 float along=min(d,lanternArc.z);
 float a=along*lanternArc.w;
 float sn=sin(a),cs=cos(a);
 float h=p.y-lanternArc.y;
 float over=d-along;
 // Centreline arc followed by a tangent. Bound the depth of the moving
 // canopy so the top of a tall tree cannot cross through the curve axis.
 float localHeight=min(h,10.)+max(0.,h-10.)*.18;
 float lift=2.*sin(.5*a)*sin(.5*a)/lanternArc.w;
 p.y+=lift+over*sn+localHeight*(cs-1.);
 p.z+=d-sn/lanternArc.w-over*cs+localHeight*sn;
 return p;
}
`
    ) : "";
    const lanternPoint = (expr) => lastLantern ? "lanternProject(" + expr + ")" : expr;
    function lanternBend(m) {
      if (!lastLantern || !(m > lanternWaveStart && m < 63300)) return 0;
      const k = smoothEdge(lanternWaveStart, lanternWaveStart + 240, m) * (1 - smoothEdge(59600, 63300, m));
      return k < 5e-4 ? 0 : k;
    }
    function presentLanternArc(st) {
      const k = lanternArc.value;
      const m = st.distance, strength = lanternBend(m);
      if (!strength) {
        k.w = 0;
        return;
      }
      const start = roadStation(m + 36);
      const radius = 15.4;
      k.set(start, roadElevation(start), radius * 1.52, strength / radius);
    }
    function lanternOpticalCentre(v) {
      const k = lanternArc.value, d = -v.z - k.x;
      if (k.w <= 0 || d <= 0) return v;
      const u2 = Math.min(d, k.z), a = u2 * k.w, h2 = v.y - k.y;
      const r = Math.min(h2, 10) + Math.max(0, h2 - 10) * 0.18;
      v.y += 2 * Math.sin(a * 0.5) ** 2 / k.w + (d - u2) * Math.sin(a) + r * (Math.cos(a) - 1);
      v.z += d - Math.sin(a) / k.w - (d - u2) * Math.cos(a) + r * Math.sin(a);
      return v;
    }
    const T = three_module_exports;
    const forwardLampExtra = phoneLayout ? 0 : 25;
    const forwardLampRange = 109 + forwardLampExtra;
    const lampOpticalDistance = (d) => d - forwardLampExtra * T.MathUtils.smoothstep(d, 48, 108);
    const lampPathGLSL = forwardLampExtra ? "float lampDistance(float d){return fogLimit>100.?d-25.*smoothstep(48.,108.,d):d;}" : "float lampDistance(float d){return d;}";
    const { sin, cos, abs, sqrt, exp, PI, min, max, pow } = Math;
    const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z), sat = (x) => max(0, min(1, x)), mix = (a, b, f) => a + (b - a) * f;
    const bell = (x, c, w2) => exp(-((x - c) ** 2) / (w2 * w2));
    function curve(data, t) {
      if (t <= data[0][0]) return data[0][1];
      for (let i = 1; i < data.length; i++) if (t <= data[i][0]) {
        const [a, x] = data[i - 1], [b, y] = data[i], [c, z] = data[i - 2] || [a, x], [d, w2] = data[i + 1] || [b, y];
        const h2 = (t - a) / (b - a);
        return mix(x, y, h2 * h2 * (3 - 2 * h2)) + (b - a) * h2 * (1 - h2) * ((1 - h2) * (y - z) / (b - c) - h2 * (w2 - x) / (d - a));
      }
      return data.at(-1)[1];
    }
    function reflectorMap() {
      const w2 = 512, h2 = 192, data = new Uint16Array(w2 * h2), sqr = (x) => x * x;
      const gauss = (x, w3) => Math.exp(-sqr(x / w3));
      const fade = (a, b, x) => {
        const u2 = Math.max(0, Math.min(1, (x - a) / (b - a)));
        return u2 * u2 * (3 - 2 * u2);
      };
      for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) {
        const x = ((i + 0.5) / w2 - 0.5) * 2.6, y = (j + 0.5) / h2 - 0.64;
        const right = fade(-0.02, 0.16, x);
        const upper = -0.012 + 0.033 * right - 0.031 * x * x + 22e-4 * sin(46 * x + 0.3);
        const cut = 1 - fade(upper - 0.019, upper + 0.014, y);
        const hot = gauss(x - 0.016, 0.137) * gauss(y + 0.038 - 0.015 * right, 0.072);
        const fan = gauss(x, 0.332) * gauss(y + 0.073, 0.168);
        const spill = gauss(x, 0.581) * gauss(y + 0.135, 0.3);
        const arc = Math.hypot((x + 0.036 * y) / 0.386, (y + 0.023) / 0.235) + 0.038 * sin(x * 24 + y * 12);
        const rim = (0.137 * gauss(arc - 0.89, 0.084) + 0.054 * gauss(arc - 1.11, 0.047)) * (0.79 + 0.21 * sin(x * 48 - y * 55));
        const u2 = x + 0.19 * y + 0.14 * x * y;
        const ribs = (0.094 * gauss(u2 - 0.258, 0.024) + 0.065 * gauss(u2 + 0.308, 0.027) - 0.061 * gauss(u2 + 0.24, 0.019) + 0.062 * gauss(u2 - 0.442, 0.027)) * gauss(y + 0.058, 0.154);
        const shoulder = 0.103 * gauss(y + 0.11 + 0.19 * x * x, 0.041) * gauss(x, 0.58);
        const pattern = 0.44 * hot + 0.61 * fan + 0.21 * spill + rim + ribs + shoulder;
        const faint = 0.039 * gauss(x, 0.62) * gauss(y, 0.174);
        const value = (pattern * cut + faint) * (1 - fade(1, 1.28, abs(x))) * fade(-0.64, -0.42, y) * (1 - fade(0.21, 0.35, y));
        data[j * w2 + i] = T.DataUtils.toHalfFloat(Math.max(0, value));
      }
      const map = new T.DataTexture(data, w2, h2, T.RedFormat, T.HalfFloatType);
      map.generateMipmaps = false;
      map.magFilter = map.minFilter = T.LinearFilter;
      map.name = "Low beam \u2022 angular distribution";
      map.needsUpdate = true;
      return map;
    }
    const LOW_BEAM = `
 uniform highp sampler2D beamMap;
 float lampPair(vec3 d){
   float f=dot(aim,d);
   if(f<=.35)return 0.;
   float inv=1./max(1.7,f-.96);
   float x=dot(cross(aim,beamUp),d);
   float y=(dot(beamUp,d)+.19)*inv+.64;
   vec2 left=vec2(.5+((x+.67)*inv+.035)/2.6,y);
   vec2 right=vec2(.5+((x-.67)*inv-.057)/2.6,y-.002);
   float power=.49*textureLod(beamMap,left,0.).r+.51*textureLod(beamMap,right,0.).r;
   return power*smoothstep(.35,2.4,f);
 }
`;
    const roseLampColor = new T.Color(1, 0.56, 0.63);
    const lanternFirst = new T.Color(2.2, 0.445, 0.255), lanternLast = new T.Color(8.5, 8e-3, 4e-3);
    const lanternColors = Array.from({ length: 10 }, (_, i) => lanternFirst.clone().lerp(lanternLast, i / 9));
    const STREET_LAMP_GLSL = `
 const vec3 roseLamp=vec3(1.,${roseLampColor.g},${roseLampColor.b});
${lastLantern ? ` vec3 streetHue(float kind){
   if(kind<2.5)return roseLamp;
   return mix(vec3(${lanternFirst.toArray().join(",")}),vec3(${lanternLast.toArray().join(",")}),(kind-3.)/9.);
 }
` : ""} vec3 lampSurfaceColor(float kind){
   return kind>1.5?${lastLantern ? "streetHue(kind)" : "roseLamp"}*1.29:mix(vec3(.84,.888,.966),vec3(1.47,.69,.198),kind);
 }
`;
    const INSCRIPTION_LIGHT = lastLantern ? `
uniform vec4 wordCenter,wordAxis;
const vec3 wordHue=vec3(1.,.012,.024);
vec3 lightFromWords(vec3 p,vec3 n,float air){
  vec3 v=wordCenter.xyz-p;
  float x=dot(v,wordAxis.xyz);
  v-=wordAxis.xyz*clamp(x,-wordAxis.w,wordAxis.w);
  float d2=dot(v,v)+.16*x*x;
  float face=max(0.,dot(n,v)*inversesqrt(dot(v,v)+.09));
  float k=(1.-smoothstep(54.,236.,d2))*mix(.09+.91*face,.88,air);
  return wordHue*(wordCenter.w*k*16./(d2+6.5));
}
` : "";
    const WORLD_LIGHT = `
${INSCRIPTION_LIGHT}
${WORLD_SHADOWS}
${STREET_LAMP_GLSL}
uniform vec3 car,aim,beamUp;
${LOW_BEAM}
uniform vec4 lamps[6];
uniform float skyGlow,clearing,fogDensityScale;
uniform vec3 ambientSky,weatherAir,weatherClearingAir,weatherBeamTint;
uniform float skyTime,weatherMoon,weatherAurora,weatherDusk,weatherClouds,weatherStars,weatherIceGloss;
uniform bool externalVolFog;
vec3 winterLightingParts(vec3 p,vec3 n,float beamThrough,float air,out float directBeam) {
 vec3 d=p-car;

 float d2=max(dot(d,d),0.01);
 vec3 front=-d*inversesqrt(d2);
 float nd=clamp(dot(n,front),0.,1.);
 float head=lampPair(d);
 head*=beamThrough*min(1.3,350./d2)*mix(min(1.33,nd*11.),.876,air);
 if(head>.001) head*=headShadow(p,n);
 directBeam=head;
 vec3 light=head*weatherBeamTint+ambientSky;
 for(int i=0;i<6;i++) {
   vec4 L=lamps[i];
   if(L.w<0.)continue;
   vec3 v=L.xyz-p;
   float rad=dot(v,v)+.1;
   if(rad>=1250.)continue;
   float inv=inversesqrt(rad);
   float vis=mix(clamp(dot(v*inv,n),.0,1.),.92,air);
   float cone=smoothstep(-.05,.8,v.y*inv);
   float k=(.35+.65*cone)*vis*60./(rad+5.)*(1.-smoothstep(230.,1250.,rad));
   if(k>.001) k*=lampShadow(i,p,n);
   light+=k*lampSurfaceColor(L.w);
 }
 ${lastLantern ? "if(wordCenter.w>0.)light+=lightFromWords(p,n,air);" : ""}
 return light;
}
vec3 winterIncident(vec3 p,vec3 n,float beamThrough,float air) {
 float beam;
 return winterLightingParts(p,n,beamThrough,air,beam);
}
vec3 winterLight(vec3 p,vec3 n){return winterIncident(p,n,1.,0.);}
// Optical depth shared by the road, bulb and the scattered light.
// The short final fade lies inside the geometry streaming range.
uniform float fogLimit,airTime;
uniform int fogSamples;
uniform bool unshadowedMist;
uniform vec4 cachedRay[6];
${lampPathGLSL}
float transmittance(float meters){
  return exp(-meters*fogDensityScale*(.014+.005*skyGlow+.000053*meters))*
     (1.-smoothstep(.765*fogLimit,fogLimit,meters));
}
vec3 fogAtLamp(int i,vec3 r,float endT){
 vec4 lamp=lamps[i];
 if(lamp.w<0. || (unshadowedMist && cachedRay[i].w<=0.))return vec3(0.);
 vec3 rel=unshadowedMist?cachedRay[i].xyz:lamp.xyz-cameraPosition;
 float along=dot(rel,r);
 const float radius=13.;
 if(along+radius<0. || along-radius>endT)return vec3(0.);
 vec3 h=rel-r*along;
 float h2=dot(h,h),dist=length(rel);
 if(h2>=radius*radius || dist>=fogLimit+(fogLimit>100.?${forwardLampExtra}.:0.))return vec3(0.);
 float span=sqrt(radius*radius-h2);
 float start=max(-along,-span),finish=min(span,endT-along);
 if(start>=finish)return vec3(0.);
 // Equiangular quadrature. Clipping the integration to the nearest
 // opaque surface leaves only the air between that surface and the eye.
 float b=sqrt(h2+.105);
 float lo=atan(start/b),hi=atan(finish/b);
 float integral=0.;
 int taps=fogSamples;
 for(int k=0;k<6;k++){
   if(k>=taps)break;
   float z=b*tan(mix(lo,hi,(float(k)+.5)/float(taps)));
   vec3 toLamp=h-z*r;
   float len2=dot(toLamp,toLamp);
   float inv=inversesqrt(len2+.01);
   float cone=smoothstep(-.12,.73,toLamp.y*inv);
   float phase=1./(1.13+.62*z*inv);
   float falloff=1.-smoothstep(20.,radius*radius,len2);
   // Mobile integrates the glow in air without projecting a pole shadow.
   // The road, car and boughs still sample the original surface shadows.
   float lit=1.;
   if(!unshadowedMist){
    vec3 pos=lamp.xyz-toLamp;
    vec4 q=lampClips[i]*vec4(pos,1.);
    if(q.w>.30 && max(abs(q.x),abs(q.y))<q.w){
     vec3 ndc=q.xyz/q.w;
     vec4 rect=lampTiles[i];
     vec2 uv=rect.xy+clamp(.5+.5*ndc.xy,vec2(.004),vec2(.996))*rect.zw;
     float visibility=texture(winterDepth,vec3(uv,ndc.z*.5+.4998));
     lit=mix(visibility,1.,smoothstep(.84,1.,max(abs(ndc.x),abs(ndc.y))));
    }
   }
   integral+=lit*falloff*phase*(.40+.87*cone);
 }
 vec3 p=lamp.xyz-h;
 float density=1.+.115*sin(dot(p,vec3(.71,.91,.31))-.55*airTime)
                   +.07*sin(dot(p,vec3(-1.3,1.08,.63))-.33*airTime);
 vec3 tint=lamp.w>1.5?${lastLantern ? "streetHue(lamp.w)" : "roseLamp"}*1.34:mix(vec3(.86,.917,1.),vec3(1.54,.67,.193),lamp.w);
 return tint*(.155*density*integral*(hi-lo)/(b*float(taps))*(unshadowedMist?cachedRay[i].w:transmittance(lampDistance(dist))));
}
${lastLantern ? `
// Integrate two overlapping ellipsoids of scattered light along the camera
// ray. Clip each at the nearest opaque surface, including trunks and banks.
vec3 mistAtWords(vec3 ray,float endT){
 vec3 rel=wordCenter.xyz-cameraPosition;
 float along=dot(rel,ray);
 if(along < -12. || along>endT+14.)return vec3(0.);
 vec3 h=rel-ray*along;
 float h2=dot(h,h);
 if(h2>440.)return vec3(0.);
 float l=wordAxis.w;
 float x=dot(h,wordAxis.xyz);
 float off=max(0.,h2-x*x);
 float peak=exp(-.5*(off/1.26+x*x/(.72+.43*l*l)));
 float halo=exp(-.5*(off/12.+x*x/(13.+.8*l*l)));
 float nearAir=smoothstep(-1.,1.,along*.46);
 float farAir=smoothstep(-1.,1.,(endT-along)*.46);
 float mist=smoothstep(-1.,1.,along*.14)*smoothstep(-1.,1.,(endT-along)*.14);
 vec3 a=h+ray*along*.027;
 float pattern=1.+.117*sin(dot(a,vec3(.69,.77,-.32))-.34*airTime)
                  +.059*sin(dot(a,vec3(.27,-1.34,.9))+.46*airTime);
 float depth=transmittance(max(0.,length(rel)-3.));
 float core=peak*nearAir*farAir*(.28+.28*smoothstep(24.,66.,along));
 return wordHue*wordCenter.w*depth*pattern*(core+.123*halo*mist);
}
` : ""}
vec3 winterVolumetricOnly(vec3 r,float len) {
 float scatter=max(0.,dot(aim,r));
 vec3 haze=vec3(.028,.026,.023)*weatherBeamTint*pow(scatter,34.)*(1.-exp(-len*.044));
 for(int i=0;i<6;i++)haze+=fogAtLamp(i,r,len);
 ${lastLantern ? "if(wordCenter.w>0.)haze+=mistAtWords(r,len);" : ""}
 return haze;
}
vec3 winterFog(vec3 c,vec3 p) {
 vec3 ray=p-cameraPosition;
 float len=length(ray); vec3 r=ray/max(.001,len);
 float through=transmittance(len);
 float low=1.-smoothstep(-.035,.225,r.y);
 vec3 air=weatherAir+clearing*low*weatherClearingAir;
 if(externalVolFog) return c*through+air*(1.-through);
 return c*through+winterVolumetricOnly(r,len)+air*(1.-through);
}`;
    const lightUniforms = { beamMap: { value: reflectorMap() }, clearing: { value: 0 }, airTime: { value: 0 }, fogLimit: { value: 109 }, car: { value: V() }, aim: { value: V() }, beamUp: { value: V(0, 1, 0) }, lamps: { value: Array.from({ length: 6 }, () => new T.Vector4()) }, skyGlow: { value: 1 } };
    if (lastLantern) {
      lightUniforms.lanternArc = lanternArc;
      lightUniforms.wordCenter = { value: new T.Vector4(0, 0, 0, 0) };
      lightUniforms.wordAxis = { value: new T.Vector4(1, 0, 0, 1) };
    }
    lightUniforms.fogSamples = { value: 6 };
    lightUniforms.unshadowedMist = { value: false };
    lightUniforms.cachedRay = { value: Array.from({ length: 6 }, () => new T.Vector4()) };
    lightUniforms.externalVolFog = { value: false };
    lightUniforms.fogDensityScale = { value: activeWeather.fogDensity };
    lightUniforms.ambientSky = { value: new T.Vector3(...activeWeather.ambientRGB) };
    lightUniforms.weatherAir = { value: new T.Vector3(...activeWeather.airRGB) };
    lightUniforms.weatherClearingAir = { value: new T.Vector3(...activeWeather.clearingAirRGB) };
    lightUniforms.weatherBeamTint = { value: new T.Vector3(...activeWeather.beamTint) };
    lightUniforms.skyTime = { value: 0 };
    lightUniforms.weatherMoon = { value: activeWeather.moonGlow };
    lightUniforms.weatherAurora = { value: activeWeather.aurora };
    lightUniforms.weatherDusk = { value: activeWeather.duskGlow };
    lightUniforms.weatherClouds = { value: activeWeather.cloudCover };
    lightUniforms.weatherStars = { value: activeWeather.starVis };
    lightUniforms.weatherIceGloss = { value: activeWeather.iceGloss };
    const fogFrustum = new T.Frustum(), fogPV = new T.Matrix4(), fogSphere = new T.Sphere(new T.Vector3(), 13.2);
    function cacheFog(camera) {
      if (!detail.mobileDrive) return;
      camera.updateMatrixWorld(true);
      fogFrustum.setFromProjectionMatrix(fogPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const limit = lightUniforms.fogLimit.value, sky = lightUniforms.skyGlow.value;
      for (let i = 0; i < 6; i++) {
        const L = lightUniforms.lamps.value[i], R = lightUniforms.cachedRay.value[i], eye = camera.position;
        const radius = fogSphere.center.set(L.x, L.y, L.z).distanceTo(eye);
        const d = limit > 100 ? lampOpticalDistance(radius) : radius;
        if (L.w < 0 || d >= limit || !fogFrustum.intersectsSphere(fogSphere)) {
          R.set(0, 0, 0, 0);
          continue;
        }
        const tr2 = Math.exp(-d * (0.014 + 5e-3 * sky + 53e-6 * d)) * (1 - T.MathUtils.smoothstep(d, 0.765 * limit, limit));
        R.set(L.x - eye.x, L.y - eye.y, L.z - eye.z, tr2);
      }
    }
    const world = new T.Scene(), wc = new T.PerspectiveCamera(60, 16 / 9, 0.06, 121 + forwardLampExtra);
    const room = new T.Scene(), cam = new T.PerspectiveCamera(60, 16 / 9, 0.025, 12), cabin = new T.Group();
    room.add(cabin);
    const rnd = /* @__PURE__ */ (() => {
      let a = 287;
      return () => (a = Math.imul(a, 1664525) + 1013904223 >>> 0) / 4294967296;
    })();
    function piece(g, geom, mat, x = 0, y = 0, z = 0) {
      let m = new T.Mesh(geom, mat);
      g.add(m);
      m.position.set(x, y, z);
      return m;
    }
    function group(g, x = 0, y = 0, z = 0) {
      let o = new T.Group();
      g.add(o);
      o.position.set(x, y, z);
      return o;
    }
    function line3(g, pts, r, m, steps = 12, seg = 6) {
      const crv = new T.CatmullRomCurve3(pts.map((a) => V(...a)));
      return piece(g, new T.TubeGeometry(crv, steps, r, seg, false), m);
    }
    addShadowUniforms(T, lightUniforms);
    function emitter(col) {
      return new T.ShaderMaterial({
        uniforms: { ...lightUniforms, radiance: { value: new T.Color(...col) } },
        transparent: true,
        depthWrite: true,
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.OneMinusSrcAlphaFactor,
        vertexShader: `
    ${LANTERN_VERTEX}
    varying vec3 centreRay,localPoint;
    void main(){
      centreRay=${lanternPoint("modelMatrix[3].xyz")}-cameraPosition;
      float farMix=smoothstep(29.,47.,length(centreRay));
      localPoint=mat3(modelMatrix)*position*(1.+farMix*2.35);
      // Conservative raster bounds only. The coverage below determines the
      // physical size and aperture. Keep foreground occluders in the depth test.
      vec3 rel=centreRay+localPoint;
      vec3 viewPoint=mat3(viewMatrix)*rel;
      gl_Position=projectionMatrix*vec4(viewPoint,1.);
    }`,
        fragmentShader: WORLD_LIGHT + `
    varying vec3 centreRay,localPoint;
    uniform vec3 radiance;
    void main(){
      float dist=length(centreRay);
      if(dist<=29.){
        gl_FragColor=vec4(radiance*transmittance(length(centreRay+localPoint)),1.);
        return;
      }
      float pathLength=lampDistance(dist);
      if(pathLength>=fogLimit)discard;
      vec3 dir=centreRay/dist;
      vec3 lateral=normalize(vec3(-dir.z,0.,dir.x)),vertical=cross(lateral,dir);
      vec2 q=vec2(dot(localPoint,lateral),dot(localPoint,vertical))*
             (dist/(dist+dot(localPoint,dir)));
      // Project the original .21 m ellipsoid onto its local tangent plane.
      // Clip at the underside of the steel case, 5 mm below its centre.
      const vec3 radii=vec3(.3465,.1113,.1554);
      vec3 across=lateral*radii,above=vertical*radii;
      float invW2=1./dot(across,across),tilt=dot(across,above)*invW2;
      float height=length(above-across*tilt);
      float cap=sign(dir.y)*length((above-across*tilt).xz);
      vec2 px=max(vec2(.0001),fwidth(q)*smoothstep(29.,47.,dist));
      float coverage=0.;
      // Four columns, each integrated vertically over the whole pixel.
      for(int i=0;i<4;i++){
        float x=q.x+((float(i)+.5)*.25-.5)*px.x;
        float reach=sqrt(max(0.,1.-x*x*invW2));
        float low=tilt*x-height*reach;
        float high=tilt*x+cap*reach-.005*vertical.y;
        coverage+=clamp((min(q.y+.5*px.y,high)-max(q.y-.5*px.y,low))/px.y,0.,1.);
      }
      float visible=.25*coverage*(1.-smoothstep(.63*fogLimit,fogLimit,pathLength));
      if(visible<.00001)discard;
      float air=exp(-pathLength*(.014+.005*skyGlow+.000053*pathLength));
      gl_FragColor=vec4(radiance*air,visible);
    }`
      });
    }
    const white = emitter([8, 8.35, 8.7]), amber = emitter([12, 5.6, 1.77]);
    const pink = emitter(roseLampColor.clone().multiplyScalar(11.35).toArray());
    const redEmitters = [];
    function lampEmitter(w2) {
      if (w2 < 3) return w2 === 2 ? pink : w2 === 1 ? amber : white;
      const i = w2 - 3;
      return redEmitters[i] || (redEmitters[i] = emitter(lanternColors[i].clone().multiplyScalar(11.35).toArray()));
    }
    const poleMat = new T.ShaderMaterial({ uniforms: { ...lightUniforms }, vertexShader: LANTERN_VERTEX + `varying vec3 P,N;void main(){ P=(modelMatrix*vec4(position,1.)).xyz;N=normalize(mat3(modelMatrix)*normal);gl_Position=projectionMatrix*viewMatrix*vec4(${lanternPoint("P")},1.);}`, fragmentShader: WORLD_LIGHT + `
varying vec3 P,N;void main(){gl_FragColor=vec4(winterFog(vec3(.113,.087,.074)*winterLight(P,normalize(N)),P),1.);}` });
    let allLamps = [];
    const routeLength = 2500;
    const routeBends = [
      [34, 108, 0.3],
      [120, 232, -0.31],
      [252, 322, 0.315],
      [343, 410, -0.335],
      [438, 532, 0.038],
      [544, 588, 0],
      [634, 752, -0.255],
      [795, 892, 0.334],
      [903, 973, -0.267],
      [987, 1059, 0.346],
      [1127, 1244, -0.17],
      [1260, 1328, -0.33],
      [1346, 1447, 0.266],
      [1512, 1614, -0.345],
      [1631, 1690, 0.216],
      [1710, 1778, -0.19],
      [1804, 1920, 0.356],
      [1929, 2028, -0.28],
      [2052, 2118, 0.32],
      [2152, 2246, -0.39],
      [2272, 2360, 0]
    ];
    const bendSpeeds = [80, 72, 58, 55, 77, 92, 95, 70, 58, 58, 80, 87, 68, 70, 55, 68, 76, 65, 56, 60, 78];
    function roadSlope(s) {
      if (endless) return rally.x(s, true);
      let prev = 0;
      for (const [a, b, k] of routeBends) {
        if (s <= a) return prev;
        if (s < b) return prev + (k - prev) * (0.5 - 0.5 * cos(PI * (s - a) / (b - a)));
        prev = k;
      }
      return prev;
    }
    function roadX(s) {
      if (endless) return rally.x(s);
      let x = -6, prev = 0;
      for (const [a, b, k] of routeBends) {
        if (s <= a) break;
        const length = b - a, u2 = min(1, (s - a) / length);
        x += (k - prev) * (0.5 * length * (u2 - sin(PI * u2) / PI) + max(0, s - b));
        prev = k;
      }
      return x;
    }
    const highPoints = [
      [100, 0],
      [268, 8.2],
      [459, -2.1],
      [736, 13.3],
      [998, -1.7],
      [1232, 11],
      [1511, -5.7],
      [1749, 8.2],
      [1965, -3.6],
      [2227, 12.4],
      [2445, 1.3]
    ];
    function contour(t) {
      return t * t * t * (10 + t * (6 * t - 15));
    }
    function profileAt(s, grade) {
      if (endless) return rally.profile(s, grade);
      let [a, y] = highPoints[0];
      if (s <= a) return grade ? 0 : y;
      for (let i = 1; i < highPoints.length; i++) {
        const [b, z] = highPoints[i];
        if (s < b) {
          const t = (s - a) / (b - a);
          return grade ? (z - y) * 30 * t * t * (1 - t) * (1 - t) / (b - a) : mix(y, z, contour(t));
        }
        a = b;
        y = z;
      }
      return grade ? 0 : y;
    }
    function roadElevation(s) {
      return profileAt(s, false);
    }
    const bankedTurns = [[3, 4.6], [4, 3.2], [8, 5.2], [10, 5.7], [11, 4.1], [15, 5.4], [18, 3.5], [19, 5.6], [20, 4]].map(([n, deg]) => {
      const [a, b, k] = routeBends[n - 1], prev = routeBends[n - 2]?.[2] || 0;
      return [a - (n === 4 ? 6 : 11), b + (n === 3 ? 6 : 10), -Math.sign(k - prev) * Math.tan(deg * PI / 180)];
    });
    function roadTilt(s) {
      const k = roadSlope(s), d = 1 + k * k;
      let tilt2 = profileAt(s, true) * k / d;
      if (endless) return tilt2 + rally.bank(s) / sqrt(d);
      for (const [a, b, slope] of bankedTurns) {
        if (s <= a) break;
        if (s < b) {
          const t = (s - a) / (b - a);
          tilt2 += slope * contour(min(1, t / 0.48, (1 - t) / 0.41)) / sqrt(d);
          break;
        }
      }
      return tilt2;
    }
    function bankReach(off) {
      const x = abs(off);
      return x <= 8 ? off : Math.sign(off) * (8 + 4 * Math.tanh((x - 8) / 4));
    }
    function roadLevel(s, off = 0) {
      return roadElevation(s) + bankReach(off) * roadTilt(s);
    }
    function roadAt(s, x) {
      return roadLevel(s, x - roadX(s));
    }
    const stationLimit = routeLength + 192;
    const routeTable = endless ? null : new Float64Array(stationLimit * 4 + 1);
    if (!endless) for (let i = 1; i < routeTable.length; i++) routeTable[i] = routeTable[i - 1] + Math.hypot(0.25, roadX(i * 0.25) - roadX((i - 1) * 0.25), roadElevation(i * 0.25) - roadElevation((i - 1) * 0.25));
    function trackDistance(s) {
      if (endless) return rally.dist(s);
      if (s <= 0) return s;
      let i = Math.floor(s * 4);
      if (i >= routeTable.length - 1) return routeTable[routeTable.length - 1] + s - stationLimit;
      return mix(routeTable[i], routeTable[i + 1], 4 * s - i);
    }
    const verges = endless ? [] : routeBends.map(([a, b, k], i) => {
      const prev = routeBends[i - 1]?.[2] ?? 0, mid = (k + prev) * 0.5;
      const radius = 2 * (b - a) * (1 + mid * mid) ** 1.5 / (PI * abs(k - prev));
      const start = trackDistance(a), end = trackDistance(b), length = end - start;
      const tight = radius <= 100;
      const next = routeBends[i + 1];
      const until = tight ? min(end + 25, next ? trackDistance(next[0]) : routeLength) : end;
      return { start, end, length, until, tight, outside: -Math.sign(k - prev) };
    });
    function outerWidening(s, side) {
      if (endless) {
        const delta = rally.width(s);
        if (delta) return delta;
      }
      const m = trackDistance(s);
      for (const v of endless ? rally.sector(s).turns : verges) {
        if (m <= v.start) return 0;
        if (m >= v.until) continue;
        if (side !== v.outside) return 0;
        const u2 = (m - v.start) / v.length;
        if (v.tight) {
          const entry = 1 + (m - v.start - 0.55 * v.length) / 24;
          const exit = (v.until - m) / (v.until - v.end + 5);
          return 2.5 * contour(max(0, min(1, entry, exit)));
        }
        const t = max(0, min(1, (u2 - 0.34) / 0.21, (1 - u2) / 0.35));
        return 2 * t * t * (3 - 2 * t);
      }
      return 0;
    }
    const sprintRanges = routeBends.map(([a, b]) => ({ a, b }));
    function bendTreeSetback(s) {
      for (const { a, b } of endless ? rally.sector(s).turns : sprintRanges) {
        if (s <= a) return 0;
        if (s < b) {
          const m = trackDistance(s);
          const t = min(1, (m - trackDistance(a)) / 6, (trackDistance(b) - m) / 6);
          return t * t * (3 - 2 * t);
        }
      }
      return 0;
    }
    const gladeBounds = [
      [1010, 0, 0],
      [1048, 5, 9],
      [1100, 19, 26],
      [1145, 29, 21],
      [1190, 37, 29],
      [1238, 32, 39],
      [1290, 25, 36],
      [1330, 31, 24],
      [1373, 26, 19],
      [1400, 19, 22],
      [1458, 9, 6],
      [1500, 0, 0]
    ];
    const openSnowStart = 30300;
    const waveForestStart = lanternWaveStart + 500, waveForestFull = waveForestStart + 300;
    function waveWoodland(m) {
      return 1 - smoothEdge(59600, 62e3, m);
    }
    function lanternDensity(m, brush = false) {
      if (m <= 20300 || m >= 62e3) return 1;
      if (m < 3e4) {
        if (brush || m >= 27300) return 1;
        if (m < 21300) return 1 - 0.8 * contour((m - 20300) / 1e3);
        if (m <= 26300) return 0.2;
        return 0.2 + 0.8 * contour((m - 26300) / 1e3);
      }
      if (m < openSnowStart) return 1 - contour((m - 3e4) / 300);
      if (m <= waveForestStart) return 0;
      return smoothEdge(waveForestStart, waveForestFull, m);
    }
    function gladeWidth(s, side, planting = false) {
      if (endless) {
        const gap = rally.glade(s, side);
        if (!lastLantern) return gap;
        const m2 = trackDistance(s);
        if (m2 <= 26300 || m2 >= 62e3) return gap;
        if (m2 >= lanternWaveStart) {
          const opening = gap * (1 - waveWoodland(m2));
          if (planting) return opening;
          return mix(opening, 65, (1 - lanternDensity(m2)) ** 3);
        }
        const close = contour(sat((m2 - 26300) / 1e3)) * (1 - contour(sat((m2 - 3e4) / 300)));
        const edge = gap && close && rally.sector(s).glade ? gap * (1 - close) : gap;
        if (planting || m2 <= 3e4) return edge;
        const bare = 1 - lanternDensity(m2);
        return mix(edge, 65, m2 < 30300 ? bare : bare * bare * bare);
      }
      const m = trackDistance(s);
      if (m <= 1010 || m >= 1500) return 0;
      const k = side < 0 ? 1 : 2;
      let i = 1;
      while (m > gladeBounds[i][0]) i++;
      const a = gladeBounds[i - 1], b = gladeBounds[i];
      const t = (m - a[0]) / (b[0] - a[0]);
      const width = mix(a[k], b[k], t * t * (3 - 2 * t));
      const ripple = 1.35 * sin(0.099 * m + side * 0.9) + 0.78 * sin(0.178 * m - 1.6 * side);
      return width + ripple * Math.min(1, width / 12);
    }
    function roadStation(m) {
      if (endless) return rally.station(m);
      if (m <= 0) return m;
      let a = 0, b = routeTable.length - 1;
      if (m >= routeTable[b]) return stationLimit + m - routeTable[b];
      while (a + 1 < b) {
        let k = a + b >> 1;
        if (routeTable[k] < m) a = k;
        else b = k;
      }
      return 0.25 * (a + (m - routeTable[a]) / (routeTable[b] - routeTable[a]));
    }
    const finishStation = endless ? 0 : roadStation(routeLength);
    const worldEnd = Math.ceil(finishStation) + 156;
    const bendNotes = endless ? [] : routeBends.map(([a, b, k], i) => {
      const direction = Math.sign(k - (i ? routeBends[i - 1][2] : 0));
      const from = trackDistance(a), to = trackDistance(b);
      const restartAt = i < 5 ? [0, 108, 231, 327, 426][i] : Math.floor(from - 19);
      return [Math.round(trackDistance((a + b) * 0.5)), to, direction, bendSpeeds[i], restartAt];
    });
    const roadLamps = endless ? [] : [
      [-75, -1, 0],
      [-34, 1, 1],
      [-6, -1, 1],
      [32, 1, 1],
      [65, -1, 0],
      [103, 1, 0],
      [203, -1, 1],
      [241, 1, 1],
      [283, -1, 0],
      [320, 1, 0],
      [363, 1, 1],
      [407, -1, 1],
      [505, -1, 0],
      [547, 1, 0],
      [581, -1, 1],
      [612, 1, 1],
      [658, -1, 0],
      [726, 1, 0],
      [814, -1, 1],
      [851, -1, 1],
      [898, 1, 0],
      [938, 1, 0],
      [1004, -1, 1],
      [1043, -1, 1],
      [1148, 1, 0],
      [1194, 1, 0],
      [1240, 1, 0],
      [1310, 1, 1],
      [1357, -1, 1],
      [1409, -1, 1],
      [1507, 1, 0],
      [1554, 1, 0],
      [1600, 1, 1],
      [1645, -1, 1],
      [1691, -1, 1],
      [1740, 1, 0],
      [1793, 1, 0],
      [1898, -1, 1],
      [1941, -1, 1],
      [1988, 1, 1],
      [2032, 1, 0],
      [2073, 1, 0],
      [2127, -1, 1],
      [2175, -1, 1],
      [2223, 1, 0],
      [2264, 1, 0],
      [2361, -1, 1],
      [2414, -1, 1],
      [2454, 1, 0],
      [2496, 1, 1],
      [2538, -1, 1],
      [2592, 1, 0],
      [2630, 1, 0]
    ].map(([m, k, w2]) => [roadStation(m), k, w2]);
    let driveMass = activeVehicle.mass, frontDist = activeVehicle.frontDist, rearDist = activeVehicle.rearDist, driveWB = frontDist + rearDist;
    const driveClamp = (v, a, b) => max(a, min(v, b));
    const respond = (x, y, k, h2) => x + (y - x) * (1 - exp(-h2 * k));
    const smoothEdge = (a, b, x) => {
      let f = sat((x - a) / (b - a));
      return f * f * (3 - 2 * f);
    };
    let gearRatios = activeVehicle.gearRatios;
    let topSpeedKmh = activeVehicle.topSpeedKmh;
    let upshiftRpm = activeVehicle.upshiftRpm;
    function roadAttitude(c) {
      const cb = cos(c.body), sb = sin(c.body);
      let front = 0, rear = 0, right = 0;
      for (const w2 of c.wheels) {
        const y = roadAt(c.s + cb * w2.z - sb * w2.b, c.x + sb * w2.z + cb * w2.b);
        if (w2.z > 0) front += y;
        else rear += y;
        right += y * w2.side;
      }
      c.roadY = roadAt(c.s, c.x);
      c.roadPitch = Math.atan2(front - rear, 2 * driveWB);
      c.roadRoll = Math.atan2(right, 2 * (0.735 + 0.7475));
    }
    function rallyProtection(metres) {
      return metres >= 1e4 && typeof endless !== "undefined" && endless;
    }
    function newCar(metres = 0) {
      let s = roadStation(metres);
      const car = {
        s,
        x: roadX(s),
        body: Math.atan(roadSlope(s)),
        u: 0,
        v: 0,
        t: 0,
        speed: 0,
        yawRate: 0,
        yawAcc: 0,
        ax: 0,
        az: 0,
        delta: 0,
        angle: 0,
        handRate: 0,
        turnHold: 0,
        gripMotion: 0,
        leftGrip: 0.025,
        hbPhase: 0,
        hbReach: 0,
        hbLift: 0,
        hbTap: 0,
        gas: 0,
        brake: 0,
        hand: 0,
        beta: 0,
        sprayL: 0,
        sprayR: 0,
        plumes: [snowPulse(-1), snowPulse(1)],
        rpm: 870,
        gear: 1,
        fromGear: 1,
        nextGear: 1,
        shift: -1,
        wait: 0,
        ht: 0,
        bounce: 0,
        bodyPitch: 0,
        bodyRoll: 0,
        pitchRate: 0,
        rollRate: 0,
        lean: 0,
        headX: 0,
        headZ: 0,
        polePower: 0,
        poleSide: 0,
        poleAge: 0,
        recoveryUnlocked: rallyProtection(metres),
        recoverableHit: false,
        impactDistance: 0,
        wakeAge: 2,
        crashing: false,
        crashed: false,
        crashAge: 0,
        crashSide: 0,
        crashDrag: 0,
        bankRise: 0,
        treeNote: 0,
        crashSpeed: 0,
        headLean: 0,
        leanSpeed: 0,
        contactLoad: 0,
        edgeLoad: 0,
        catchTime: 0,
        catchHold: 0,
        leftHold: 0,
        liftTime: 0,
        exitTime: 0,
        exitSide: 0,
        exitDrive: 0,
        exitGrip: 0,
        exitIntent: 0,
        seatBack: 0,
        seatRate: 0,
        pullArmed: true,
        pullTime: 0,
        pull: 0,
        driftSide: 0,
        driftPress: 0,
        driftReturn: 0,
        strikeSide: 0,
        strikeUp: 0,
        strikeRoll: 0,
        strikePitch: 0,
        hitHeading: 0,
        sideRate: 0,
        upRate: 0,
        tiltRate: 0,
        nodRate: 0,
        turnRate: 0,
        look: 0,
        roll: 0,
        rough: 0,
        correct: 0,
        frontSet: 0,
        reverseHold: 0,
        wallTime: 0,
        damage: 0,
        impact: 0,
        bank: 0,
        slide: 0,
        slideRange: 0,
        maxSlide: 0,
        bestAngle: 0,
        distance: metres,
        steerInput: 0,
        wheels: [0, 1, 2, 3].map((i) => ({
          side: i % 2 ? 1 : -1,
          z: i < 2 ? frontDist : -rearDist,
          b: (i % 2 ? 1 : -1) * (i < 2 ? 0.735 : 0.7475),
          rolling: 0,
          slip: 0,
          lat: 0,
          fz: 0,
          deep: 0,
          fx: 0,
          fy: 0
        }))
      };
      roadAttitude(car);
      return car;
    }
    function shiftTo(c, next) {
      c.shift = 0;
      c.fromGear = c.gear;
      c.nextGear = next;
      c.wait = 1.08;
    }
    const trunkBins = /* @__PURE__ */ new Map();
    function registerTree(x, s, radius, batch) {
      const tree = { x, s, radius };
      if (batch) batch.push(tree);
      else indexTrunk(tree);
    }
    function indexTrunk(tree) {
      const { s, radius } = tree;
      const reach = 2.6 + radius;
      for (let b = Math.floor((s - reach) / 8); b <= Math.floor((s + reach) / 8); b++) {
        if (!trunkBins.has(b)) trunkBins.set(b, []);
        trunkBins.get(b).push(tree);
      }
    }
    function replaceTreeBatches(batches) {
      trunkBins.clear();
      for (const trees of batches) for (const tree of trees) indexTrunk(tree);
    }
    function advanceBody(c, h2, rot) {
      c.treeNote = max(0, c.treeNote - h2);
      let hit = null;
      const speed = Math.hypot(c.u, c.v);
      c.body += rot;
      const off = abs(c.x - roadX(c.s));
      const steps = off < 3 ? 1 : max(1, Math.ceil((h2 * speed + 2.55 * abs(rot)) / 0.1));
      const dt = h2 / steps;
      const cb = cos(c.body), sb = sin(c.body);
      for (let j = 0; j < steps; j++) {
        c.s += dt * (c.u * cb - c.v * sb);
        c.x += dt * (c.u * sb + c.v * cb);
        if (off < 3) continue;
        const near = trunkBins.get(Math.floor(c.s / 8));
        if (!near) continue;
        for (const tree of near) {
          const dx = tree.x - c.x, ds = tree.s - c.s;
          if (abs(dx) > 3.1 || abs(ds) > 3.1) continue;
          const x = dx * cb - ds * sb, z = dx * sb + ds * cb;
          const bx = driveClamp(x, -0.705, 0.705), bz = driveClamp(z, -2.16, 2.13);
          const rx = x - bx, rz = z - bz, r = tree.radius + 0.17;
          const d2 = rx * rx + rz * rz;
          if (d2 >= r * r || d2 < 1e-14) continue;
          const d = sqrt(d2), nx = rx / d, nz = rz / d, depth = r - d + 1e-5;
          c.x -= (cb * nx + sb * nz) * depth;
          c.s -= (cb * nz - sb * nx) * depth;
          const arm = bz * nx - bx * nz;
          const closing = c.v * nx + c.u * nz + arm * c.yawRate;
          if (closing <= 0) continue;
          const incoming = Math.hypot(c.u, c.v);
          const nose = bz === 2.13 && nz > 0.6 && c.u > 0.55 * incoming && closing > 0.32 * incoming;
          const fatal = nose && incoming > 70 / 3.6;
          const yawI = activeVehicle.yawInertia || 2480;
          const push = 1.018 * closing / (1 + driveMass * arm * arm / yawI);
          c.v -= push * nx;
          c.u -= push * nz;
          c.yawRate = driveClamp(c.yawRate - push * arm * driveMass / yawI, -2.35, 2.35);
          if (closing > 0.4) c.treeNote = 1.25;
          if (!hit || closing > hit.closing) {
            hit = {
              closing,
              side: driveClamp(nx + 0.5 * bx * abs(nz), -1, 1),
              arm: bz / 2.16,
              strength: 1.88 * (1 - exp(-closing * 0.205))
            };
          }
          if (fatal && !c.crashing) {
            c.impactDistance = trackDistance(c.s);
            c.recoveryUnlocked ||= rallyProtection(c.impactDistance);
            c.recoverableHit = c.recoveryUnlocked;
            c.crashing = true;
            c.crashSide = driveClamp(x / 0.78, -1, 1);
            c.crashAge = 0;
            c.crashSpeed = 3.6 * incoming;
            c.crashDrag = 20;
            c.u *= 0.1;
            c.v *= 0.1;
            c.yawRate *= 0.35;
            c.contactLoad *= 0.2;
            c.pitchRate -= 0.44;
          }
        }
      }
      return hit;
    }
    function cornerExit(c, throttle, steer, raw, h2) {
      const enabled = c.gear > 0 && c.u > 15 && !c.crashing && c.bank < 0.34 && c.brake < 0.08 && c.hand < 0.06;
      if (!enabled) {
        c.liftTime = c.exitTime = c.exitSide = c.exitDrive = c.exitGrip = c.exitIntent = 0;
        return;
      }
      if (throttle < 0.13) {
        c.liftTime = min(0.6, c.liftTime + h2);
        c.exitTime = 0;
      } else if (throttle > 0.28) {
        if (c.liftTime >= 0.105 && abs(steer) > 0.46 && steer * c.delta > 0 && raw * steer > 0.12) {
          c.exitTime = 1.2;
          c.exitSide = Math.sign(steer);
          c.exitIntent = 0;
        }
        c.liftTime = 0;
      }
      const side = c.exitSide;
      if (raw * side < -0.06 || c.yawRate * side < -0.12 || c.beta * side > 0.055 || abs(c.beta) > 0.29) c.exitTime = 0;
      const pressing = smoothEdge(0.14, 0.8, throttle);
      const turn = smoothEdge(0.46, 0.87, steer * side);
      if (c.exitTime > 0) c.exitIntent = max(c.exitIntent, turn);
      const speed = smoothEdge(15, 21, c.u);
      const stable = 1 - smoothEdge(0.09, 0.24, abs(c.beta));
      const intent = 0.64 * c.exitIntent + 0.36 * turn;
      const target = intent * pressing * speed * smoothEdge(0, 0.59, c.exitTime) * stable;
      c.exitDrive = respond(c.exitDrive, target, target > c.exitDrive ? 24 : 17, h2);
      c.exitTime = max(0, c.exitTime - h2);
      const settling = smoothEdge(0.065, 0.19, abs(c.beta));
      c.exitGrip = respond(c.exitGrip, c.exitDrive, c.exitDrive > c.exitGrip ? 40 : 5 - 2 * settling, h2);
      if (c.exitDrive < 1e-4) c.exitDrive = 0;
      if (c.exitGrip < 1e-4) c.exitGrip = 0;
    }
    function slidePickup(c, throttle, braking, handbrake, h2) {
      const slip = abs(c.beta);
      if (c.gear <= 0 || c.crashing || braking > 0.04 || handbrake > 0.08) {
        c.pullTime = c.pull = 0;
        c.pullArmed = throttle < 0.13 || handbrake > 0.08 && c.pullArmed && c.gas < 0.72;
        return 0;
      }
      if (throttle < 0.13) {
        c.pullTime = 0;
        if (c.gas < 0.47) c.pullArmed = true;
      } else if (c.pullArmed && throttle > 0.26) {
        c.pullArmed = false;
        if (slip > 0.16 && c.speed > 3 && c.u > 0) c.pullTime = 1.15;
      }
      const envelope = smoothEdge(0, 0.37, c.pullTime);
      const target = envelope * smoothEdge(0.12, 0.85, throttle) * smoothEdge(0.04, 0.55, c.gas);
      c.pull = respond(c.pull, target, target > c.pull ? 30 : 22, h2);
      c.pullTime = max(0, c.pullTime - h2);
      if (c.pull < 1e-4) c.pull = 0;
      const forward = smoothEdge(0.01, 0.32, c.u / max(1, c.speed));
      return c.pull * forward * smoothEdge(0.165, 0.52, slip) * smoothEdge(3, 8, c.speed) * (1 - smoothEdge(0.04, 0.57, c.hand)) * (1 - smoothEdge(0.02, 0.35, c.brake));
    }
    function driftControl(c, input, raw, h2) {
      const slip = abs(c.beta);
      if (c.gear < 0 || c.speed < 3.5 || c.crashing || c.brake > 0.28) {
        c.driftSide = c.driftPress = c.driftReturn = 0;
        return 0;
      }
      if (input.handbrake > 0.08 && c.hand > 0.4 && abs(c.yawRate) > 0.12) {
        c.driftSide = slip > 0.055 ? Math.sign(c.beta) : -Math.sign(c.yawRate);
        c.driftPress = c.driftReturn = 0;
      }
      c.driftReturn = max(0, c.driftReturn - h2);
      if (!c.driftSide) return 0;
      const correction = c.driftSide * raw;
      if (input.handbrake > 0.08) c.driftPress = 0;
      else c.driftPress = driveClamp(c.driftPress + h2 * (correction > 0.38 ? smoothEdge(0.38, 0.93, correction) : -2.8), 0, 0.55);
      if (c.hand < 0.14 && (c.beta * c.driftSide < 0.052 || c.driftPress >= 0.54 || c.catchTime <= 0)) {
        c.driftReturn = 1.1;
        c.driftSide = c.driftPress = 0;
        return 0;
      }
      return (1 - smoothEdge(0.16, 0.54, c.driftPress)) * (1 - smoothEdge(0.405, 0.73, slip)) * smoothEdge(0.052, 0.15, slip) * smoothEdge(0, 0.7, c.catchTime) * (1 - smoothEdge(0.16, 0.82, c.hand)) * smoothEdge(3.5, 8, c.speed);
    }
    function settleImpact(c, h2) {
      c.t += h2;
      c.crashAge += h2;
      const decay = exp(-h2 * 12);
      c.ax *= decay;
      c.az *= decay;
      c.yawAcc *= decay;
      c.impact *= decay;
      c.seatBack *= decay;
      c.headX *= decay;
      c.headZ *= decay;
      c.look *= decay;
      c.rollRate += h2 * (-105 * c.bodyRoll - 16 * c.rollRate);
      c.pitchRate += h2 * (-145 * c.bodyPitch - 17 * c.pitchRate);
      c.bodyRoll += h2 * c.rollRate;
      c.bodyPitch += h2 * c.pitchRate;
      c.sprayL *= decay;
      c.sprayR *= decay;
      c.rpm = respond(c.rpm, 870 + 14 * sin(c.t * 11), 7, h2);
      headDynamics(c, 0, 0, 0, 0, h2);
    }
    function returnToRoad(c) {
      const pose = newCar(max(0, c.impactDistance - 4));
      const rolling = 5;
      for (const wheel of pose.wheels) wheel.rolling = rolling;
      Object.assign(c, pose, {
        t: c.t,
        bestAngle: c.bestAngle,
        maxSlide: c.maxSlide,
        recoveryUnlocked: true,
        wakeAge: 0,
        speed: rolling,
        u: rolling,
        rpm: rolling * (activeVehicle.rpmFactor || 30.15) * gearRatios[1]
      });
    }
    function stepCar(c, input, h2) {
      if (c.crashed) {
        settleImpact(c, h2);
        if (typeof poleImpacts !== "undefined") poleImpacts.step(c, h2, c.x, c.s, c.body);
        if (c.recoverableHit && c.crashAge >= 4 - 1e-8) returnToRoad(c);
        return;
      }
      if (c.wakeAge < 2) {
        c.wakeAge = min(2, c.wakeAge + h2);
        if (c.wakeAge < 0.62) input = { steer: 0, brake: 0, throttle: 0, handbrake: 0, assist: input.assist };
      }
      const mass = driveMass, spd = c.speed;
      if (c.crashing) input = { brake: 0.32, steer: c.steerInput, throttle: 0 };
      c.t += h2;
      c.wait = max(0, c.wait - h2);
      let throttle = sat(input.throttle || 0), braking = sat(input.brake || 0);
      if (c.gear < 0) {
        if (throttle > 0.1 && c.u > -0.48) {
          c.gear = 1;
          c.shift = -1;
          c.wait = 0.45;
          c.reverseHold = 0;
        } else {
          let tmp3 = throttle;
          throttle = braking;
          braking = tmp3;
        }
      } else {
        if (braking > 0.55 && spd < 0.45 && throttle < 0.05) c.reverseHold += h2;
        else c.reverseHold = 0;
        if (c.reverseHold > 0.42) {
          c.gear = -1;
          c.shift = -1;
          c.wait = 0.45;
          c.reverseHold = 0;
          throttle = braking;
          braking = 0;
        }
      }
      const rpmF = activeVehicle.rpmFactor || 30.15;
      const isManual = transmissionMode === "manual";
      if (input.manualGear) {
        const to = c.gear + input.manualGear;
        const topG = gearRatios.length - 1;
        if (c.gear >= 1 && !c.crashing && !c.crashed && c.shift < 0 && to >= 1 && to <= topG) {
          const proj = spd * rpmF * gearRatios[to];
          if (isManual) {
            if (!(input.manualGear < 0 && proj > 6650)) {
              shiftTo(c, to);
              c.wait = 0;
              c.manualHold = false;
            }
          } else if (!(input.manualGear < 0 && proj > 6100) && !(input.manualGear > 0 && proj < 1050)) {
            shiftTo(c, to);
            c.wait = 3.59;
            c.manualHold = true;
          }
        }
      }
      if (isManual) {
        c.manualHold = false;
      } else if (c.manualHold && c.shift < 0) {
        const pred = spd * rpmF * gearRatios[c.gear];
        if (!c.wait || c.gear < 1 || pred > 6050 || pred < 850) { c.wait = 0; c.manualHold = false; }
      }
      if (c.shift >= 0) {
        c.shift += h2 / 0.59;
        if (c.shift >= 0.5) c.gear = c.nextGear;
        if (c.shift >= 1) c.shift = -1;
      } else if (!isManual && c.gear > 0 && !c.wait) {
        const topG = gearRatios.length - 1;
        if (c.gear < topG && spd * rpmF * gearRatios[c.gear] > upshiftRpm[c.gear]) shiftTo(c, c.gear + 1);
        else if (c.gear > 1 && spd * rpmF * gearRatios[c.gear - 1] < 3560) shiftTo(c, c.gear - 1);
      }
      const reverse = c.gear < 0;
      c.gas = respond(c.gas, throttle, throttle > c.gas ? 7 : 13, h2);
      c.brake = respond(c.brake, braking, 16, h2);
      c.hand = respond(c.hand, sat(+input.handbrake || 0), input.handbrake ? 20 : 11, h2);
      const fast = smoothEdge(18.9, 25, c.u);
      const coasting = fast * (1 - smoothEdge(0.04, 0.55, c.gas)) * (1 - c.brake) * (1 - c.hand);
      c.frontSet = respond(c.frontSet, coasting, coasting > c.frontSet ? 10 : 2.08, h2);
      const set = fast * c.frontSet * (1 - smoothEdge(0.085, 0.2, abs(c.beta))) * (1 - c.hand);
      const offGas = c.frontSet * coasting * (1 - smoothEdge(0.105, 0.235, abs(c.beta)));
      const pickup = set * c.gas * smoothEdge(0.014, 0.073, abs(c.delta));
      let raw = driveClamp(input.steer || 0, -1, 1);
      c.catchTime = c.hand > 0.12 ? 2.85 : max(0, c.catchTime - h2);
      const drift = driftControl(c, input, raw, h2);
      const handRecovery = smoothEdge(0, 0.7, c.catchTime) * (1 - smoothEdge(0.04, 0.65, c.hand)) * smoothEdge(0.136, 0.48, abs(c.beta)) * smoothEdge(3, 10, spd) * (reverse ? 0 : 1);
      const slideSide = Math.sign(c.beta);
      const severe = reverse || c.crashing ? 0 : smoothEdge(0.26, 0.55, abs(c.beta)) * smoothEdge(1.4, 4.2, spd) * (1 - smoothEdge(0.04, 0.64, c.hand)) * smoothEdge(-0.48, 0.02, c.u / max(spd, 1));
      const manualCatch = severe * smoothEdge(0.035, 0.68, max(slideSide * raw, slideSide * c.steerInput));
      const recovery = max(handRecovery, manualCatch);
      const slideSpeed = input.assist === false || reverse || c.crashing ? 0 : smoothEdge(15, 25, spd) * smoothEdge(0.1, 0.3, abs(c.beta)) * (1 - smoothEdge(0.12, 0.55, c.hand));
      const easeIn = slideSpeed * smoothEdge(0, 0.55, raw * slideSide) * (1 - 0.22 * drift);
      const sustainedCatch = smoothEdge(0.38, 0.87, slideSide * c.steerInput);
      const digitalRate = raw === 0 ? 10 + 3.8 * recovery + 5.3 * manualCatch : (raw * c.steerInput < 0 ? 14 : 5.2) + recovery * 3.55 + manualCatch * (2.35 + 5.9 * sustainedCatch);
      c.steerInput = respond(c.steerInput, raw, (input.digital ? digitalRate : 18 + 4 * manualCatch) * (1 - 0.18 * easeIn), h2);
      const low = smoothEdge(0.5, 7, spd), maxLock = 0.066 + 0.497 / (1 + 0.012 * spd * spd);
      const slipHelp = input.assist === false || reverse ? 0 : low;
      const desiredAssist = slipHelp * driveClamp(0.66 * c.beta - 0.096 * c.yawRate, -0.36, 0.36) * smoothEdge(0.028, 0.22, abs(c.beta) + abs(c.yawRate) * 0.09);
      c.correct = respond(c.correct, desiredAssist * (1 - drift * (0.2 - 0.155 * c.gas)), 10, h2);
      const steer = c.steerInput;
      const catchInput = steer * slideSide;
      const caught = recovery * max(slipHelp, input.assist === false ? 0 : manualCatch) * smoothEdge(0.12, 0.76, catchInput) * (1 - 0.85 * drift);
      const gripRise = raw * slideSide > 0 ? min(caught, c.catchHold + 7.75 * h2) : 0;
      c.catchHold = max(gripRise, max(0, c.catchHold - h2 * mix(1.42, 0.82, smoothEdge(0.24, 0.86, c.catchHold)))) * (reverse || input.assist === false || input.handbrake ? 0 : 1);
      const unwind = driveClamp(abs(c.beta) - (0.21 + 0.06 * slideSpeed) * slideSide * c.yawRate, 0.085, 0.555);
      const driverLock = mix(mix(maxLock, 0.555, recovery), unwind, c.catchHold * smoothEdge(0, 0.6, catchInput));
      const blendedAssist = c.correct * (1 - max(c.catchHold, recovery) * smoothEdge(0, 0.82, abs(steer)));
      const manual = driverLock * steer * (0.64 + 0.36 * steer * steer) + blendedAssist;
      const aligned = catchInput > 0 ? max(severe, handRecovery) * smoothEdge(0, 0.15, slideSide * c.correct) : 0;
      const progressive = mix(c.correct, slideSide * mix(0.555, unwind, c.catchHold), abs(steer) ** 4.5);
      const adjusting = smoothEdge(0.02, 0.52, catchInput) * drift;
      const trimAngle = slideSide * min(0.52, 0.92 * abs(c.beta) + 0.015);
      const fine = mix(c.correct, trimAngle, smoothEdge(0, 1, catchInput));
      const turnBack = slideSide * c.yawRate;
      const settling = max(c.driftSide ? 1 : smoothEdge(0, 0.65, c.driftReturn), 0.48 * slideSpeed) * slipHelp * smoothEdge(0.06, 0.57, turnBack) * smoothEdge(0.04, 0.74, catchInput) * (1 - smoothEdge(0.27, 0.59, abs(c.beta)));
      const trimEnd = slideSide * max(0.028, abs(c.beta) - (0.14 + 0.07 * slideSpeed) * turnBack);
      const rackTarget = mix(mix(manual, progressive, aligned), fine, adjusting);
      const eased = mix(rackTarget, trimEnd, (0.81 + 0.1 * slideSpeed) * settling);
      const reserve = slideSpeed * smoothEdge(0.36, 0.92, catchInput) * (1 - smoothEdge(0.62, 1.05, abs(c.beta))) * (1 - 0.36 * drift);
      const request = driveClamp(eased * (1 - 0.13 * reserve), -0.555, 0.555);
      const rackSpeed = 1.72 + 1.08 * recovery + manualCatch * (0.42 + 0.76 * sustainedCatch);
      c.delta += driveClamp(request - c.delta, -h2 * rackSpeed, h2 * rackSpeed);
      const yawNeed = driveClamp(2.6 * abs(c.beta) - slideSide * c.yawRate, -0.65, 1);
      const growing = smoothEdge(0, 0.85, -slideSide * c.yawRate);
      const driftReserve = c.driftSide ? 0.29 * smoothEdge(0.26, 0.56, abs(c.beta)) * smoothEdge(0.025, 0.49, -slideSide * c.yawRate) * (1 - smoothEdge(0.12, 0.75, c.hand)) : 0;
      const driftExit = c.driftSide ? max(
        smoothEdge(0.29, 0.54, c.driftPress),
        1 - smoothEdge(0.052, 0.15, abs(c.beta)),
        1 - smoothEdge(0, 0.46, c.catchTime)
      ) * (1 - smoothEdge(0.14, 0.66, c.hand)) : smoothEdge(0, 0.75, c.driftReturn);
      const liftBite = 1 + 0.44 * manualCatch * growing * (1 - 0.65 * c.gas);
      const recoveryLoad = (catchInput > 0 ? recovery * catchInput * yawNeed * liftBite : 0.48 * handRecovery * catchInput) * (1 - 0.79 * drift);
      cornerExit(c, throttle, steer, raw, h2);
      const pull = slidePickup(c, throttle, braking, input.handbrake, h2);
      const cruise = -2.24 * Math.tanh(15.7 * c.delta / 2.24);
      const sustained = abs(raw) > 0.58 && raw * c.steerInput > 0;
      c.turnHold = sustained ? min(1.05, c.turnHold + h2) : max(0, c.turnHold - 3 * h2);
      const parking = (1 - smoothEdge(4.17, 6.11, spd)) * smoothEdge(0.34, 1.05, c.turnHold) * smoothEdge(0.1, 0.31, abs(c.delta));
      const target = mix(cruise, -15.7 * c.delta, parking);
      const error2 = target - c.angle;
      const winding = abs(target) > abs(c.angle) && target * c.angle >= 0;
      const rateLimit = winding ? mix(5.25, 3.24, parking) : 6.65;
      const response = 16.5 - 4 * parking;
      const travelLimit = min(rateLimit, sqrt(122 * abs(error2)));
      const desiredRate = driveClamp(0.99 * response * error2, -travelLimit, travelLimit);
      const slowing = (desiredRate - c.handRate) * c.handRate < 0;
      const acceleration = driveClamp((desiredRate - c.handRate) * response * 1.94, slowing ? -89 : -47, slowing ? 89 : 47);
      c.handRate += h2 * acceleration;
      const before = c.angle;
      c.angle += h2 * c.handRate;
      if (abs(error2) < 3e-5 && abs(c.handRate) < 1e-3) {
        c.angle = target;
        c.handRate = 0;
      }
      const rimStep = rimFromGrip(c.angle) - rimFromGrip(before);
      c.gripMotion = respond(c.gripMotion, smoothEdge(0.12, 2.4, abs(c.handRate)), 17, h2);
      if (input.handbrake > 0.08) c.hbTap = max(c.hbTap, 0.279 - 0.125 * c.hbPhase);
      c.hbTap = max(0, c.hbTap - h2);
      const grabbing = c.hbTap > 0 || input.handbrake > 0.08;
      c.hbPhase = driveClamp(c.hbPhase + h2 * (grabbing ? c.hbPhase < 1 ? 6.85 : 9.6 : c.hbPhase > 1 ? -10.6 : -5.85), 0, 2);
      c.hbReach = smoothEdge(0, 1, c.hbPhase);
      c.hbLift = smoothEdge(1, 2, c.hbPhase);
      const hold = c.hbReach > 0 || c.shift >= 0;
      if (hold && c.leftHold < 1) {
        const base = gripPose(before, -1, 0).pitch;
        c.leftGrip = mix(base, c.leftGrip, smoothEdge(0, 1, c.leftHold));
      }
      c.leftHold = hold ? 1 : max(0, c.leftHold - h2 / 0.16);
      if (c.leftHold > 0) c.leftGrip = driveClamp(c.leftGrip - rimStep, -1.67, 1.72);
      else c.leftGrip = gripPose(c.angle, -1, 0).pitch;
      const turn = c.delta, cb = cos(c.body), sb = sin(c.body);
      const ratio = reverse ? (activeVehicle.reverseRatio || 10.3) : gearRatios[c.gear], cut = c.shift < 0 ? 1 : 1 - 0.73 * bell(c.shift, 0.49, 0.195);
      const rearSpin = 0.5 * (c.wheels[2].rolling + c.wheels[3].rolling);
      c.rpm = respond(c.rpm, max(860 + sin(c.t * 11) * 14, min(6750, abs(rearSpin) * rpmF * ratio + max(0, 1 - spd / 6) * c.gas * 1660)), 14, h2);
      const torque = activeVehicle.torquePeak + activeVehicle.torqueBell * bell(c.rpm, activeVehicle.torquePeakRpm || 3900, activeVehicle.torqueBellWidth || 1880) - (activeVehicle.torqueDrop ?? 36) * smoothEdge(activeVehicle.torqueDropStart || 5450, 6500, c.rpm);
      const limiter = reverse ? 1 - smoothEdge(4.1, 7, spd) : 1 - smoothEdge(topSpeedKmh - 3, topSpeedKmh + 3, spd * 3.6);
      const drive = (reverse ? -1 : 1) * min(5500, torque * ratio * 0.89 / (activeVehicle.wheelRadius || 0.318)) * c.gas * cut * limiter * (1 - 0.98 * c.hand) * (1 - 0.9 * c.brake) * (1 + max(0.5 * c.exitDrive, 0.38 * pull));
      const slideBrake = reverse || c.crashing || c.brake < 1e-4 || input.handbrake > 0.08 ? 0 : c.brake * smoothEdge(36, 60, spd * 3.6) * smoothEdge(0.102, 0.28, abs(c.beta)) * (1 - smoothEdge(0.04, 0.55, c.hand)) * smoothEdge(-0.8, 0, c.u / max(spd, 1));
      let brakeSupport = 0;
      let F = 0, L = 0, M = 0, rough = 0, bank = 0, compression = 0, weight = 0;
      let impulse = 0, hitDirection = 0, hitArm = 0, closing = 0;
      let rise = 0, riseRoll = 0, risePitch = 0, pack = 0;
      for (let i = 0; i < 4; i++) {
        const w2 = c.wheels[i], front = i < 2, b = w2.b, z = w2.z;
        const wx = c.x + cb * b + sb * z, ws = c.s + cb * z - sb * b, off = wx - roadX(ws);
        const edge = typeof roadSurface === "function" ? roadSurface(ws, off) : null;
        const beyond = abs(off) - (edge?.edge ?? 4.86);
        const loose = smoothEdge(-1.16, 0.19, beyond), deep = smoothEdge(-0.17, 0.8, beyond);
        const rut = edge ? edge.rut : bell(abs(off) - 0.78, 0, 0.26);
        const height = edge ? edge.height : 0.014 * sin(ws * 1.5 + off) + deep * 0.42;
        const ground = min(0.32, max(0, height - 0.014) * 0.61 * smoothEdge(-0.45, 0.14, beyond));
        w2.rise = ground;
        rise += ground * 0.25;
        riseRoll += ground * 0.25 * w2.side;
        risePitch += ground * 0.25 * z;
        pack += deep * 0.25;
        w2.deep = loose;
        bank = max(bank, deep);
        const steerAngle = front ? Math.atan2(Math.tan(turn), 1 - b * Math.tan(turn) / driveWB) : 0;
        const sn = sin(steerAngle), cs = cos(steerAngle), across = c.v + c.yawRate * z, forward = c.u - c.yawRate * b;
        const long = forward * cs + across * sn, lat = across * cs - forward * sn;
        const fz = max(420, mass * ((front ? rearDist : frontDist) * 9.81 + (front ? -1 : 1) * 0.52 * c.az) / driveWB * 0.5 - w2.side * mass * 0.52 * c.ax / (front ? 2.77 : 3.18));
        const mu = (0.583 + 0.026 * rut + 0.019 * sin(ws * 0.131) + 9e-3 * sin(ws * 0.333 + off) - 0.157 * loose) * (front ? 1 : 1.034) * activeWeather.muScale * activeVehicle.muBonus;
        const bite = pull * (1 - 0.85 * deep);
        const cap = fz * mu * (front ? 1 + 0.031 * set + 0.035 * offGas + 0.18 * c.exitGrip : 1 + 0.034 * offGas + 0.31 * c.exitGrip + 0.32 * recoveryLoad + 0.18 * c.catchHold) * (1 + (front ? 0.17 : 0.21) * bite);
        const longitudinal = front ? cap : cap * (1 + 0.22 * bite);
        const angle = Math.atan2(lat, max(3.7, abs(long)));
        const hand = front ? 0 : c.hand;
        const direction = Math.tanh(long * 2.7);
        const brakeDemand = c.brake * (front ? 0.32 : 0.18) * mass * 7.7;
        const engineDrag = front ? 0 : (1 - c.gas) * (min(295, abs(long) * 14) + 106 * coasting);
        const diff = front ? (activeVehicle.frontShare > 0 ? driveClamp((rearSpin - w2.rolling) * 28 * activeVehicle.diffLock, -240, 240) : 0) : driveClamp((rearSpin - w2.rolling) * 52 * activeVehicle.diffLock, -380, 380);
        const share = 0.5 - driveClamp(0.024 * c.ax, -0.14, 0.14) * w2.side * c.exitDrive;
        const axleShare = front ? activeVehicle.frontShare : activeVehicle.rearShare;
        const ask = (axleShare * share * drive + (axleShare > 0 ? diff : 0)) - (engineDrag + brakeDemand) * direction;
        const slideReserve = front ? 0 : max(
          0.19 * c.exitGrip * smoothEdge(0.055, 0.185, abs(c.beta)),
          0.51 * max(c.catchHold, recovery * smoothEdge(0.025, 0.68, catchInput) * (1 - 0.8 * drift)),
          driftReserve,
          0.29 * driftExit
        );
        brakeSupport += mu * fz;
        const brakeLimit = front ? 0.93 : 0.93 - 0.34 * slideBrake;
        const driveForce = driveClamp(ask, -brakeLimit * longitudinal, (0.93 - slideReserve) * longitudinal);
        const balance = sqrt(max(0.01, 1 - (driveForce / longitudinal) ** 2));
        const flex = Math.tanh(angle * (front ? 14 * (1 + 0.066 * set + 0.048 * offGas) : 15.5 * (1 + 0.05 * offGas))) * (1 - 0.15 * smoothEdge(0.135, 0.51, abs(angle)));
        const resisting = front ? smoothEdge(0, 0.15, angle * slideSide) : 0;
        const lateral = -cap * balance * flex * (front ? 1 - 0.56 * recoveryLoad * resisting : 1 - 0.085 * pickup);
        const lock = -0.78 * cap / max(1.7, Math.hypot(lat, long));
        const fx2 = mix(driveForce, lock * long, hand), fy = mix(lateral, lock * lat, hand);
        const surfaceDrag = (0.014 + 0.047 * loose + (0.025 + 0.075 * smoothEdge(4, 17, spd)) * deep) * fz * activeWeather.dragScale;
        const drag = surfaceDrag / max(1.8, Math.hypot(long, lat));
        const fl = fx2 * cs - fy * sn - drag * forward, fr = fy * cs + fx2 * sn - drag * across;
        F += fl;
        L += fr;
        M += fr * z - fl * b;
        const slipTarget = driveClamp(ask / longitudinal, -1, 1) * 0.091 + driveClamp((ask - driveForce) / longitudinal, -0.26, 0.59) * 0.98;
        w2.rolling = respond(w2.rolling, (long + slipTarget * max(3, abs(long))) * (1 - hand), 21, h2);
        w2.fz = fz;
        w2.fx = fx2;
        w2.fy = fy;
        w2.slip = (w2.rolling - long) / max(3, abs(long));
        w2.lat = angle;
        const textureHeight = mix(height, 7e-3, smoothEdge(-0.41, 0.2, beyond));
        rough += 0.25 * (textureHeight + 0.012);
        compression += 0.25 * textureHeight * z;
        weight += 0.25 * textureHeight * w2.side;
        if (beyond > -0.32) {
          const side = Math.sign(off), k = roadSlope(ws), Linv = side / Math.hypot(1, k);
          const nr = (cb + k * sb) * Linv, nf = (sb - k * cb) * Linv;
          const outward = max(0, across * nr + forward * nf);
          const face = smoothEdge(-0.32, 0.52, beyond) * (1 - smoothEdge(0.67, 1.3, beyond));
          const uphill = face * (0.135 + 0.035 * loose);
          const compaction = (0.26 * face + 0.26 * deep) * Math.tanh(outward / 3.3);
          const resistance = fz * (uphill + compaction);
          F -= resistance * nf;
          L -= resistance * nr;
          M -= resistance * (nr * z - nf * b);
          const shock = min(1.3, face * (0.18 + 0.13 * outward) + 0.092 * deep) * smoothEdge(1, 8, spd);
          if (shock > impulse) {
            impulse = shock;
            hitDirection = nr;
            hitArm = z / 1.41;
            closing = outward;
          }
        }
      }
      c.bankRise = rise;
      c.wallTime = pack > 0.075 ? c.wallTime + h2 : max(0, c.wallTime - 3 * h2);
      const plough = pack * (0.58 + 0.084 * spd) * mass / max(1.7, spd);
      F -= plough * c.u;
      L -= plough * c.v;
      if (pull > 0) {
        const available = pull * (1 - 0.83 * smoothEdge(0.12, 0.94, pack));
        const redirect = available * min(4.5, 1.1 * abs(c.v));
        F += mass * redirect * abs(c.v) / spd;
        L -= mass * redirect * Math.sign(c.v) * c.u / spd;
      }
      if (slideBrake > 0) {
        const extra = 0.5 * slideBrake * brakeSupport / spd;
        F -= extra * c.u;
        L -= extra * c.v;
      }
      F -= 0.448 * c.u * abs(c.u);
      L -= 0.84 * c.v * abs(c.v);
      if (!c.crashing) {
        const gravity = mass * 9.81 * smoothEdge(0.05, 0.46, spd);
        F -= gravity * sin(c.roadPitch);
        L -= gravity * cos(c.roadPitch) * sin(c.roadRoll);
        if (activeWeather.windStrength > 0.25) {
          const gust = (0.55 + 0.45 * sin(c.t * 1.15) * sin(c.t * 0.47 + 1.3)) * activeWeather.windStrength * smoothEdge(6, 24, spd);
          const windForce = gust * 285;
          L += windForce * cb;
          F += windForce * sb;
        }
      }
      M -= c.yawRate * (470 + 1700 * sat(abs(c.beta) * 2.5) + max(0, 4 - spd) * 375);
      const ax = L / mass, az = F / mass, yawAcc = M / (activeVehicle.yawInertia || 2480);
      const oldYaw = c.yawRate;
      c.yawRate = driveClamp(oldYaw + yawAcc * h2, -3.6, 3.6);
      const rot = 0.5 * h2 * (c.yawRate + oldYaw), co = cos(rot), si = sin(rot);
      const u2 = c.u + az * h2, v = c.v + ax * h2;
      c.u = u2 * co + v * si;
      c.v = v * co - u2 * si;
      if (c.brake > 0.09 && c.u * u2 < 0 && abs(c.u) < 0.2) c.u = 0;
      if (abs(c.u) < 0.065 && c.gas < 0.05 && spd < 0.14) {
        c.u = 0;
        c.v = 0;
        c.yawRate = 0;
      }
      if (c.crashing) {
        c.crashAge += h2;
        const brake = exp(-h2 * c.crashDrag);
        c.u *= brake;
        c.v *= brake;
        c.yawRate *= exp(-h2 * 12);
        if (c.crashAge >= 0.208) {
          c.u = 0;
          c.v = 0;
          c.yawRate = 0;
          c.crashed = true;
        }
      }
      const oldX = c.x, oldS = c.s, oldBody = c.body, oldU = c.u, oldV = c.v;
      const wasCrashing = c.crashing;
      const contact = advanceBody(c, h2, rot);
      if (contact && !wasCrashing && (c.crashing || contact.closing > 0.32)) {
        if (c.crashing || c.t - (c.lastTreeTouch ?? -1) > 0.22)
          registerImpact(c, "tree", c.crashing ? c.crashSide : contact.side, contact.closing, c.crashing);
        c.lastTreeTouch = c.t;
      }
      if (typeof poleImpacts !== "undefined") poleImpacts.step(c, h2, oldX, oldS, oldBody, oldU, oldV);
      if (contact && contact.strength > impulse) {
        impulse = contact.strength;
        hitDirection = contact.side;
        hitArm = contact.arm;
        closing = contact.closing;
      }
      if (c.s < -4) {
        c.s = -4;
        c.v = c.u = 0;
      }
      roadAttitude(c);
      c.speed = Math.hypot(c.u, c.v);
      c.distance = trackDistance(c.s);
      if (!c.crashing && !c.recoveryUnlocked) c.recoveryUnlocked = rallyProtection(c.distance);
      c.beta = Math.atan2(c.v, max(abs(c.u), 1.85));
      c.ax = respond(c.ax, driveClamp(ax, -16, 16), 16, h2);
      c.az = respond(c.az, driveClamp(az, -17, 17), 16, h2);
      c.yawAcc = respond(c.yawAcc, driveClamp(yawAcc, -14, 14), 19, h2);
      c.bank = bank;
      c.impact = respond(c.impact, impulse, impulse > c.impact ? 39 : 9, h2);
      const crossSpeed = c.v - rearDist * c.yawRate;
      c.sprayL = emitSnow(c, c.plumes[0], crossSpeed, max(c.wheels[0].deep, c.wheels[2].deep), h2);
      c.sprayR = emitSnow(c, c.plumes[1], crossSpeed, max(c.wheels[1].deep, c.wheels[3].deep), h2);
      const bob = driveClamp(rough, -0.037, 0.045) * 0.53 + 0.93 * rise;
      c.bounce += h2 * ((bob - c.ht) * 174 - 14 * c.bounce);
      c.ht += h2 * c.bounce;
      const rollGoal = driveClamp(c.ax * 78e-4 + weight * 0.19, -0.086, 0.086) + driveClamp(1.09 * riseRoll, -0.142, 0.142);
      const pitchGoal = driveClamp(c.az * 58e-4 + compression * 0.125, -0.066, 0.066) + driveClamp(0.439 * risePitch, -0.083, 0.083);
      c.rollRate += h2 * ((rollGoal - c.bodyRoll) * 99 - 14 * c.rollRate);
      c.pitchRate += h2 * ((pitchGoal - c.bodyPitch) * 122 - 15 * c.pitchRate);
      c.bodyRoll += h2 * c.rollRate;
      c.bodyPitch += h2 * c.pitchRate;
      c.rough = respond(c.rough, driveClamp(rough + 0.93 * rise - bob, -0.025, 0.025), 30, h2);
      c.headX = respond(c.headX, driveClamp(-43e-4 * c.ax, -0.04, 0.04), 8.4, h2);
      const forwardAccel = (c.speed - spd) / h2;
      const push = smoothEdge(0.2, 2.52, forwardAccel) * max(c.exitDrive, pull);
      c.seatRate += h2 * (178 * (0.022 * push - c.seatBack) - 23 * c.seatRate);
      c.seatBack = driveClamp(c.seatBack + c.seatRate * h2, 0, 0.022);
      c.headZ = respond(c.headZ, driveClamp(37e-4 * c.az, -0.036, 0.036), 9, h2);
      headDynamics(c, impulse, hitDirection, hitArm, closing, h2);
      c.look = respond(c.look, (-0.37 * driveClamp(c.beta, -0.39, 0.39) - 0.11 * c.yawRate) * smoothEdge(2, 10, c.u), 7.8, h2);
      c.roll = c.bodyRoll * 0.74;
      const slipping = abs(c.beta) > 0.102 && c.u > 6 && bank < 0.85;
      c.slide = respond(c.slide, slipping ? 1 : 0, slipping ? 16 : 6, h2);
      if (slipping) {
        c.slideRange += c.speed * h2;
        c.maxSlide = max(c.maxSlide, c.slideRange);
        c.bestAngle = max(c.bestAngle, abs(c.beta));
      } else if (c.slide < 0.08) c.slideRange = 0;
    }
    function snowPulse(side) {
      return {
        side,
        seed: side < 0 ? 642171 : 235173,
        age: 10,
        width: 0.28,
        strength: 0,
        cool: 0,
        loaded: false,
        shoulder: false,
        previous: 0
      };
    }
    function emitSnow(c, p, crossSpeed, depth, h2) {
      const sweep = p.side * crossSpeed;
      const movement = smoothEdge(1.7, 9.3, c.speed);
      const sideLoad = smoothEdge(0.65, 3.8, sweep) * movement;
      const digging = smoothEdge(0.1, 0.94, depth) * movement;
      const energy = max(sideLoad, digging);
      const shoulder = digging > 0.19, loaded = energy > 0.042;
      const hit = shoulder && !p.shoulder;
      p.age += h2;
      p.cool -= h2;
      if (loaded && (p.cool <= 0 || hit || !p.loaded && p.age > 0.38)) {
        const noise = () => (p.seed = Math.imul(p.seed, 1664525) + 1013904223 >>> 0) / 4294967296;
        p.age = 0;
        p.width = 0.31 + 0.2 * noise() + 0.084 * digging;
        p.strength = (0.74 + 0.26 * noise()) * (shoulder ? 0.94 : 0.85);
        p.cool = p.width + 0.23 + 0.68 * noise();
      }
      p.loaded = loaded;
      p.shoulder = shoulder;
      const f = p.age / p.width;
      const env = smoothEdge(0, 0.17, f) * (1 - smoothEdge(0.4, 1, f));
      const active = env * p.strength * sqrt(energy);
      p.previous = respond(p.previous, active, active > p.previous ? 26 : 13, h2);
      return p.previous < 15e-5 ? 0 : p.previous;
    }
    function upperGrip(p) {
      return 0.025 + min(p, 1.25) + 0.442 * Math.tanh(max(0, p - 1.25) / 0.442);
    }
    function rimFromGrip(a) {
      const p = abs(a);
      return Math.sign(a) * (upperGrip(min(p, 3.55)) - 0.025 + max(0, p - 3.55));
    }
    function gripPose(a, side, motion) {
      const p = abs(a), up = a * side >= 0;
      let pitch, release = 0;
      if (p <= 3.55) {
        const stretch = max(0, p - 0.54);
        const pickup = smoothEdge(2.24, 3.55, p);
        if (up) {
          pitch = upperGrip(p);
        } else {
          pitch = 0.025 - min(0.54, p) - 0.39 * Math.tanh(stretch * 2.7) + 1.745 * pickup;
          release = 4 * pickup * (1 - pickup);
        }
      } else {
        const cycle = (p - 3.55) % 4.26, pulling = cycle < 1.9;
        const q = pulling ? cycle : cycle - 1.9;
        const f = smoothEdge(0, pulling ? 1.9 : 2.36, q);
        if (pulling) pitch = up ? upperGrip(3.55) - 2.36 * f : 0.84 - q;
        else pitch = up ? upperGrip(3.55) - 2.36 + q : -1.06 + 1.9 * f;
        if (pulling === up) release = 4 * f * (1 - f);
      }
      return { pitch, release: release * motion };
    }
    function headDynamics(c, impact, side, arm, closing, h2) {
      const intensity = smoothEdge(1.7, 9, c.speed) * smoothEdge(0.12, 1, abs(c.v));
      const direction = Math.atan2(c.v, max(abs(c.u), 3.7));
      const want = 0.085 * Math.tanh(direction * 3.1) * intensity;
      c.leanSpeed += h2 * (183 * (want - c.headLean) - 21 * c.leanSpeed);
      c.headLean += h2 * c.leanSpeed;
      const rise = max(0, impact - c.contactLoad);
      const edgeL = max(c.wheels[0].deep, c.wheels[2].deep);
      const edgeR = max(c.wheels[1].deep, c.wheels[3].deep);
      const edge = max(edgeL, edgeR), edgeSign = edgeR > edgeL ? 1 : -1;
      const brush = max(0, edge - c.edgeLoad) * smoothEdge(2, 13, c.speed);
      c.edgeLoad = max(edge, c.edgeLoad * exp(-h2 * 4));
      c.contactLoad = max(impact, c.contactLoad * exp(-h2 * 5.2));
      const shock = rise * (0.83 + 0.28 * min(1.8, closing / 4.5));
      const push = shock * side + brush * 0.33 * edgeSign;
      const lift = shock + 0.36 * brush;
      const rumble = impact * min(1, c.speed / 8) * sin(2.07 * c.s + 3.1 * arm);
      c.sideRate += 0.76 * push;
      c.upRate += 0.94 * lift;
      c.tiltRate -= 1.38 * push;
      c.nodRate -= 1.45 * lift;
      c.turnRate += 0.91 * shock * arm * side;
      c.sideRate += h2 * (-860 * c.strikeSide - 19 * c.sideRate);
      c.upRate += h2 * (7.5 * rumble - 1590 * c.strikeUp - 20 * c.upRate);
      c.tiltRate += h2 * (-710 * c.strikeRoll - 16 * c.tiltRate);
      c.nodRate += h2 * (6.9 * rumble - 1320 * c.strikePitch - 20 * c.nodRate);
      c.turnRate += h2 * (-1080 * c.hitHeading - 19 * c.turnRate);
      c.strikeSide = driveClamp(c.strikeSide + h2 * c.sideRate, -0.03, 0.03);
      c.strikeUp = driveClamp(c.strikeUp + h2 * c.upRate, -0.031, 0.031);
      c.strikeRoll = driveClamp(c.strikeRoll + h2 * c.tiltRate, -0.064, 0.064);
      c.strikePitch = driveClamp(c.strikePitch + h2 * c.nodRate, -0.058, 0.058);
      c.hitHeading = driveClamp(c.hitHeading + h2 * c.turnRate, -0.04, 0.04);
    }
    function fixtureNoise(index, salt) {
      let x = (rallySeed ^ Math.imul(index, 2654435769) ^ salt) >>> 0;
      x = Math.imul(x ^ x >>> 16, 2146121005);
      x = Math.imul(x ^ x >>> 15, 2221713035);
      return ((x ^ x >>> 16) >>> 0) / 4294967296;
    }
    const lampsPerBlock = 106;
    function lampSection(block) {
      const base = block * lampsPerBlock - 3 - rallySeed % 6;
      const sparse = base + 11 * (5 + Math.floor(2 * fixtureNoise(block, 43474))) - 3;
      const pinkStart = block % 6 === 1 + Math.floor(5 * fixtureNoise(0, 15895)) ? base + 11 * (1 + Math.floor(3 * fixtureNoise(block, 60777))) + Math.floor(2 * fixtureNoise(block, 51975)) : null;
      return { sparse, pinkStart };
    }
    function lampSlot(s) {
      const grid = Math.round((s + 6) / 42);
      const original = grid - Math.floor((grid + 3 + rallySeed % 6) / 12);
      if (original < 0) return original;
      const block = Math.floor(original / 110), i = original - 4 * block;
      const { sparse } = lampSection(block);
      if (i < sparse) return i;
      if (i >= sparse + 6) return i - 4;
      return i < sparse + 3 ? sparse : sparse + 1;
    }
    function ordinaryLamp(i) {
      const block = i < 0 ? 0 : Math.floor(i / lampsPerBlock);
      const { sparse, pinkStart } = lampSection(block);
      const j = i + 4 * block + (i < sparse ? 0 : i < sparse + 2 ? 2 : 4);
      const grid = j + Math.floor((j + 3 + rallySeed % 6) / 11);
      const shift = i === sparse ? -18 : i === sparse + 1 ? 18 : 0;
      const s = 42 * grid - 6 + 8 * (fixtureNoise(j, 11) - 0.5) + shift;
      const rose = pinkStart !== null && i >= pinkStart && i < pinkStart + 10;
      return { s, w: rose ? 2 : +(fixtureNoise(j, 23) < 0.53), index: j };
    }
    let lanternApproach;
    function approachSites() {
      if (lanternApproach) return lanternApproach;
      const sites = /* @__PURE__ */ new Map();
      let prev = -Infinity;
      for (let j = 0; j <= 14; j++) {
        const m = 30300 + 4e3 * (Math.pow(20, j / 14) - 1) / 19, s = roadStation(m);
        let k = lampSlot(s);
        for (const n of [k - 1, k + 1]) if (abs(ordinaryLamp(n).s - s) < abs(ordinaryLamp(k).s - s)) k = n;
        prev = max(prev + 1, k);
        sites.set(prev, { s, w: j % 2 });
      }
      lanternApproach = sites;
      return sites;
    }
    const warmLeadLamp = 35300, redLampSpacing = 1e3;
    const redLampMetres = Array.from({ length: 10 }, (_, i) => warmLeadLamp + (i + 1) * redLampSpacing);
    function lampFixture(i) {
      const p = ordinaryLamp(i);
      if (!lastLantern || p.s < 20500 || p.s > 62e3) return p;
      const m = trackDistance(p.s);
      if (m < 21300 || m >= 62e3) return p;
      if (m < 3e4) {
        p.active = i * 2 % 5 <= 0.5 + 4 * (1 - smoothEdge(21300, 26300, m));
      } else if (m < 34800) {
        const target = approachSites().get(i);
        if (target) {
          p.s = target.s;
          p.w = target.w;
        } else p.active = m < 30270 && i * 2 % 5 <= 0.5 + 4 * smoothEdge(3e4, 30270, m);
      } else if (abs(m - 48300) < 300) {
        const s = roadStation(48300);
        p.active = lampSlot(s) === i;
        if (p.active) {
          p.s = s;
          p.w = 1;
        }
      } else if (m < 48300) {
        const j = Math.round((m - warmLeadLamp) / redLampSpacing), target = warmLeadLamp + redLampSpacing * j;
        p.active = j >= 0 && j <= redLampMetres.length && abs(m - target) < 300 && lampSlot(roadStation(target)) === i;
        if (p.active) {
          p.s = roadStation(target);
          p.w = j === 0 ? 1 : 2 + j;
        }
      } else {
        const density = smoothEdge(48300, 62e3, m);
        p.active = i * 0.618033988749895 % 1 < density;
      }
      return p;
    }
    function lampSite(i) {
      return lampFixture(i).s;
    }
    function ordinaryWire(i) {
      const s = -14 + 36 * i, near = lampSlot(s);
      let prev = ordinaryLamp(near - 1).s;
      for (let j = near; j <= near + 1; j++) {
        const next = ordinaryLamp(j).s;
        if (next - prev > 70 && next - prev < 95 && s > prev + 4 && s < next - 4) return null;
        if (Math.abs(s - prev) < 2.4) return prev + 2.4;
        prev = next;
      }
      return Math.abs(s - prev) < 2.4 ? prev + 2.4 : s;
    }
    function wireSite(i) {
      const s = ordinaryWire(i);
      if (!lastLantern || s === null || s < 20500 || s > 62e3) return s;
      const m = trackDistance(s);
      if (m < 21300 || m >= 62e3) return s;
      if (m >= 30300 && m < 48300) return null;
      const density = m < 30300 ? 1 - smoothEdge(21300, 30300, m) : smoothEdge(48300, 62e3, m);
      return Math.floor(i / 4) * 0.618033988749895 % 1 < density ? s : null;
    }
    function layOutMarkers(centre = 0) {
      const poles = [];
      let bends;
      if (endless) {
        const lo = centre - 188, hi = centre + 228;
        bends = rally.bendsBetween(lo, hi).filter((b) => b.a >= lo && b.a <= hi);
        const lamp = lampSlot(centre), wire = Math.round((centre + 14) / 36);
        for (let i = lamp - 7; i <= lamp + 7; i++) {
          const p = lampFixture(i);
          if (p.active !== false) poles.push(trackDistance(p.s));
        }
        for (let i = wire - 7; i <= wire + 7; i++) {
          const s = wireSite(i);
          if (s !== null) poles.push(trackDistance(s));
        }
      } else {
        bends = verges;
        for (const [s] of roadLamps) poles.push(trackDistance(s));
        for (let s = -86; s < worldEnd - 12; s += 36) poles.push(trackDistance(s));
      }
      poles.sort((a, b) => a - b);
      const sites = [];
      function pair(target) {
        let lo = target, hi = target;
        for (let i = poles.length - 1; i >= 0; i--) if (Math.abs(poles[i] - lo) < 1.5) lo = poles[i] - 1.5;
        for (const m2 of poles) if (Math.abs(m2 - hi) < 1.5) hi = m2 + 1.5;
        const m = target - lo < hi - target ? lo : hi;
        const s = roadStation(m), approach = roadStation(m - 25);
        for (const side of [-1, 1]) {
          const offset = side * (roadSurface(s, side).edge + 0.525), x = roadX(s) + offset;
          const y = roadSurface(s, offset).worldHeight;
          const yaw = Math.atan2(roadX(approach) - x, s - approach);
          sites.push({ m, s, side, x, y, z: -s, yaw });
        }
      }
      for (const bend of bends) {
        if (!bend.tight) continue;
        for (const ahead of [40, 20, 9, 3]) pair(bend.start - ahead);
      }
      if (endless) sites.sort((a, b) => a.s - b.s || a.side - b.side);
      return sites;
    }
    function makeMarkerMotion(markers, write, capacity = markers.length) {
      const { sin: sin2, cos: cos2, hypot, min: min2, max: max2, abs: abs2, exp: exp2 } = Math;
      const down = new Uint8Array(capacity), moving = [];
      const up = new T.Vector3(0, 1, 0);
      const snow = (x, s) => roadSurface(s, x - roadX(s)).worldHeight;
      let count = 0, lastX, lastS, lastYaw;
      function stand(p, i) {
        write(i, p.x, p.y, p.z, new T.Quaternion().setFromAxisAngle(up, p.yaw));
      }
      function reset() {
        down.fill(0);
        moving.length = count = 0;
        lastX = void 0;
        markers.forEach(stand);
      }
      function remap(previous) {
        const flags = down.slice(), indices = new Int32Array(capacity).fill(-1);
        down.fill(0);
        count = 0;
        for (let i = 0; i < markers.length; i++) {
          const old = previous[i];
          if (old < 0) {
            stand(markers[i], i);
            continue;
          }
          indices[old] = i;
          down[i] = flags[old];
          count += down[i];
        }
        for (let i = moving.length - 1; i >= 0; i--) {
          const index = indices[moving[i].i];
          if (index < 0) moving.splice(i, 1);
          else moving[i].i = index;
        }
      }
      function strike(i, body, cb, sb, dx, ds) {
        const x = dx * cb - ds * sb, z = dx * sb + ds * cb;
        const bx = max2(-0.705, min2(0.705, x)), bz = max2(-2.16, min2(2.13, z));
        const rx = x - bx, rz = z - bz, d2 = rx * rx + rz * rz;
        if (d2 > 0.238 * 0.238) return;
        const p = markers[i], d = Math.sqrt(d2);
        const vx = body.v + body.yawRate * bz, vz = body.u - body.yawRate * bx;
        const speed = hypot(vx, vz);
        if (speed < 1e-6) return;
        const nx = d > 1e-6 ? rx / d : vx / speed, nz = d > 1e-6 ? rz / d : vz / speed;
        const wx = cb * nx + sb * nz, ws = cb * nz - sb * nx;
        const a = cos2(p.yaw), b = sin2(p.yaw);
        if (d > 0.17 + 0.0625 * abs2(a * wx + b * ws) + 0.026 * abs2(b * wx - a * ws)) return;
        const closing = vx * nx + vz * nz;
        if (closing <= 0) return;
        const push = 0.65 * closing + 0.28 * speed;
        const ax = 0.47 * (cb * vx + sb * vz) + push * wx, as = 0.47 * (cb * vz - sb * vx) + push * ws;
        const scale = 1 / hypot(ax, as), tx = ax * scale, ts = as * scale;
        const hit = min2(42, 0.82 * closing + 0.18 * speed);
        down[i] = 1;
        count++;
        if (!body.crashing) registerImpact(body, "marker", max2(-1, min2(1, x / 0.88)), hit);
        moving.push({
          i,
          x: p.x,
          s: p.s,
          tx,
          ts,
          axis: new T.Vector3(-ts, 0, -tx),
          yaw: new T.Quaternion().setFromAxisAngle(up, p.yaw),
          theta: 0,
          omega: 1.75 + 1.12 * hit,
          slide: 0.58 * hit,
          lift: 0,
          vy: min2(0.94, max2(0, hit - 4) * 0.045),
          landed: false
        });
      }
      function update(m, h2) {
        const drag = exp2(-(m.landed ? 14 : 7.6) * h2);
        const run = m.slide * h2 * (1 + drag) * 0.5;
        m.slide *= drag;
        m.x += m.tx * run;
        m.s += m.ts * run;
        m.vy -= 9.81 * h2;
        m.lift += m.vy * h2;
        if (m.lift < 0) {
          m.lift = 0;
          m.vy = 0;
        }
        m.omega += h2 * (13.6 * sin2(m.theta) - 0.9 * m.omega);
        m.theta += m.omega * h2;
        let stop = Math.PI * 0.5;
        if (m.theta > 0.6 || m.landed) {
          for (let j = 0; j < 2; j++) {
            const span = sin2(stop), dx = m.tx * span, ds = m.ts * span;
            const rise = snow(m.x + dx * 1.01, m.s + ds * 1.01) - snow(m.x - dx * 0.14, m.s - ds * 0.14);
            stop = Math.atan2(1.15 * span, rise);
          }
          if (m.theta >= stop || m.landed) {
            m.theta = stop;
            m.omega = 0;
            m.landed = true;
          }
        }
        const q = new T.Quaternion().setFromAxisAngle(m.axis, m.theta).multiply(m.yaw);
        const done = m.landed && m.slide < 0.012 && m.lift === 0;
        let y = snow(m.x, m.s);
        if (m.theta > 0.6 || m.landed) {
          const dx = sin2(m.theta) * m.tx, ds = sin2(m.theta) * m.ts, dy = cos2(m.theta);
          const release = m.landed ? 1 : min2(1, (m.theta - 0.6) / max2(0.1, min2(0.55, stop - 0.6)));
          let support = -Infinity;
          const corner = new T.Vector3(), samples = done ? 24 : m.landed ? 12 : 4;
          for (let i = 0; i < 4; i++) {
            corner.set(i & 1 ? 0.0625 : -0.0625, 0, i & 2 ? 0.026 : -0.026).applyQuaternion(q);
            const x = m.x + corner.x, s = m.s - corner.z;
            for (let j = 0; j <= samples; j++) {
              const r = -0.14 + 1.15 * j / samples;
              support = max2(support, snow(x + dx * r, s + ds * r) - corner.y - dy * r);
            }
          }
          y += (support - 8e-3 - y) * release;
        }
        write(m.i, m.x, y + m.lift, -m.s, q);
        return done;
      }
      function step(car, h2) {
        const x = car.x, s = car.s, yaw = car.body;
        const prev = lastX !== void 0 && abs2(lastX - x) < 1 && abs2(lastS - s) < 1 && abs2(lastYaw - yaw) < 0.2;
        const x0 = prev ? lastX : x, s0 = prev ? lastS : s, a0 = prev ? lastYaw : yaw;
        lastX = x;
        lastS = s;
        lastYaw = yaw;
        let lo = 0, hi = markers.length;
        const start = min2(s, s0) - 2.55, end = max2(s, s0) + 2.55;
        while (lo < hi) {
          const mid = lo + hi >> 1;
          if (markers[mid].s < start) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < markers.length && markers[i].s <= end; i++) {
          const p = markers[i];
          if (down[i] || p.x < min2(x0, x) - 2.55 || p.x > max2(x0, x) + 2.55) continue;
          const n = max2(1, Math.ceil((hypot(x - x0, s - s0) + 2.55 * abs2(yaw - a0)) / 0.075));
          for (let j = 1; j <= n && !down[i]; j++) {
            const f = j / n, a = a0 + (yaw - a0) * f;
            strike(i, car, cos2(a), sin2(a), p.x - x0 - (x - x0) * f, p.s - s0 - (s - s0) * f);
          }
        }
        if (!moving.length) return false;
        for (let i = moving.length - 1; i >= 0; i--) if (update(moving[i], h2)) moving.splice(i, 1);
        return true;
      }
      function checkpoint() {
        const saved = structuredClone({ down, count, lastX, lastS, lastYaw });
        const copy = ({ axis, yaw, ...motion }) => ({ ...motion, axis: axis.clone(), yaw: yaw.clone() });
        const active = moving.map(copy);
        return () => {
          down.set(saved.down);
          ({ count, lastX, lastS, lastYaw } = saved);
          moving.length = 0;
          for (const m of active) moving.push(copy(m));
        };
      }
      reset();
      return { step, reset, remap, checkpoint, get active() {
        return moving.length;
      }, get fallen() {
        return count;
      } };
    }
    function installDelineators(markers) {
      const xyz = [], index = [], ring = 16;
      for (const [j, [height, inset]] of [[-0.14, 2e-3], [-0.13, 0], [0.836, 0], [0.96, 0], [0.969, 2e-3], [0.973, 6e-3]].entries()) {
        for (let i = 0; i < ring; i++) {
          const corner = i >> 2, theta = corner * PI * 0.5 + i % 4 * PI / 6;
          const x = (corner === 0 || corner === 3 ? 1 : -1) * 0.0515 + (0.011 - inset) * cos(theta);
          const z = (corner < 2 ? 1 : -1) * 0.015 + (0.011 - inset) * sin(theta);
          const n = j * ring + i, q = j * ring + (i + 1) % ring;
          xyz.push(x, height, z);
          if (j) index.push(n - ring, n, q - ring, q - ring, n, q);
        }
      }
      for (let i = 1; i < ring - 1; i++) {
        const off = xyz.length / 3 - ring;
        index.push(0, i, i + 1, off, off + i + 1, off + i);
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
      geo.setIndex(index);
      geo.computeVertexNormals();
      const capacity = endless ? 256 : markers.length;
      const detail2 = new T.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
      if (endless) detail2.setUsage(T.DynamicDrawUsage);
      geo.setAttribute("detail", detail2);
      const mat = new T.ShaderMaterial({ uniforms: lightUniforms, vertexShader: LANTERN_VERTEX + `
 attribute vec2 detail;
 varying vec3 P,N,L;
 varying vec2 data;
 void main(){
   vec3 local=position;
   local.y+=detail.x*.59*position.x*smoothstep(.83,.959,position.y);
   vec3 n=normal;
   n.x-=detail.x*.59*n.y*step(.85,position.y);
   P=(instanceMatrix*vec4(local,1.)).xyz;
   N=mat3(instanceMatrix)*n;
   L=local;data=detail;
   gl_Position=projectionMatrix*viewMatrix*vec4(${lanternPoint("P")},1.);
 }`, fragmentShader: WORLD_LIGHT + `
 varying vec3 P,N,L;
 varying vec2 data;
 float grain(vec2 p){
   vec3 k=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
   k+=dot(k,k.yzx+33.33);
   return fract((k.x+k.y)*k.z);
 }
 void main(){
   vec3 n=normalize(N);
   vec2 xy=vec2(L.x*data.x,L.y);
   vec2 pixel=max(fwidth(xy),vec2(.0001));
   float slant=xy.y-.59*xy.x;
   float aa=max(.0004,.52*fwidth(slant));
   float band=1.-smoothstep(.15-aa,.15+aa,abs(slant-.643));
   float seed=data.y;
   float chip=grain(floor((L.xy+seed)*390.));
   float stain=sin(95.*L.x+seed*57.)*sin(74.*L.y+seed*31.);
   float soil=1.-smoothstep(.02,.35+seed*.12,L.y+stain*.052);
   vec3 plastic=mix(vec3(.57,.565,.528),vec3(.009,.010,.013),band);
   plastic*=.91+.08*seed+.11*(chip-.5)+.018*stain;
   plastic=mix(plastic,vec3(.24,.205,.168),soil*(.51+.16*chip));
   float cap=slant+.0028*stain+.003*chip;
   float snow=smoothstep(.968-.015*seed-aa,.969-.015*seed+aa,cap);
   snow=max(snow,1.-smoothstep(.011,.082,L.y+.022*stain+.036*chip));
   plastic=mix(plastic,vec3(.80,.82,.865),snow);
   float beam;
   vec3 irradiance=winterLightingParts(P,n,1.,0.,beam);
   vec3 shade=plastic*irradiance;
   // Antialias the finite width of the prismatic strip. The return is
   // illuminated only by the incident, shadow-tested headlight beam.
   if(L.z>.023&&L.y>.44&&L.y<.85){
     vec2 uv=xy-vec2(0.,.642);
     vec2 r=abs(uv)-vec2(.021,.088);
     float sd=length(max(r,vec2(0.)))+min(max(r.x,r.y),0.)-.006;
     float f=max(.0001,.55*max(pixel.x,pixel.y));
     float frame=1.-smoothstep(.005-f,.005+f,sd);
     float lens=1.-smoothstep(-f,f,sd);
     float ridge=exp(-abs(sd+.001)*790.);
     float cells=.5+.5*cos(uv.x*829.)*cos(uv.y*829.);
     float prism=mix(.89,.67+.42*cells,1.-smoothstep(.001,.006,f));
     vec3 toCar=normalize(car-P),toEye=normalize(cameraPosition-P);
     vec3 offset=toEye-toCar;
     float incidence=smoothstep(.30,.91,dot(n,toCar));
     float alignment=1./(1.+85.*dot(offset,offset));
     float returned=beam*alignment*incidence*prism*(.91+.09*seed);
     shade=mix(shade,vec3(.022,.019,.018)*irradiance,frame);
     vec3 substrate=vec3(.29,.006,.003)*irradiance;
     vec3 reflex=returned*vec3(7.7,.043,.009);
     shade=mix(shade,substrate+reflex+ridge*irradiance*.062,lens);
   }
   gl_FragColor=vec4(winterFog(shade,P),1.);
 }` });
      const mesh = new T.InstancedMesh(geo, mat, capacity);
      mesh.name = "Breakaway verge markers";
      mesh.userData.delineators = true;
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      const centre = V(), scale = V(1, 1, 1), matrix = new T.Matrix4();
      let first = Infinity, last = -Infinity;
      function write(i, x, y, z, q) {
        mesh.setMatrixAt(i, matrix.compose(centre.set(x, y, z), q, scale));
        first = min(first, z, markers[i].z);
        last = max(last, z, markers[i].z);
      }
      const motion = makeMarkerMotion(markers, write, capacity);
      function publish() {
        mesh.count = markers.length;
        markers.forEach((p, i) => detail2.setXY(i, p.side, 0.5 + 0.5 * sin(p.m * 9.163 + p.side * 2.7)));
        detail2.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.count) {
          mesh.computeBoundingSphere();
          mesh.boundingSphere.radius += 8;
        }
      }
      let section = null;
      function ensure(s) {
        if (!endless) return;
        const key = Math.floor(s / 32);
        if (section === key) return;
        const next = layOutMarkers(32 * key + 16);
        if (next.length > capacity) throw Error("Too many delineators in one rally section");
        section = key;
        const id = (p) => Math.round(p.m * 1e3) * 2 + (p.side > 0 ? 1 : 0);
        if (markers.length === next.length && next.every((p, i) => id(p) === id(markers[i]))) return;
        const slots = new Map(markers.map((p, i) => [id(p), i]));
        const previous = next.map((p) => slots.get(id(p)) ?? -1);
        const dst = mesh.instanceMatrix.array, src = dst.slice(0, 16 * markers.length);
        markers.splice(0, markers.length, ...next);
        previous.forEach((old, i) => {
          if (old >= 0) dst.set(src.subarray(16 * old, 16 * old + 16), 16 * i);
        });
        motion.remap(previous);
        publish();
      }
      publish();
      world.add(mesh);
      return {
        mesh,
        markers,
        motion,
        ensure,
        step: motion.step,
        reset: motion.reset,
        checkpoint() {
          const restoreMotion = motion.checkpoint();
          const saved = endless ? { section, sites: markers.slice() } : null;
          const matrices = structuredClone(mesh.instanceMatrix.array);
          return () => {
            if (saved) {
              section = saved.section;
              markers.splice(0, markers.length, ...saved.sites);
            }
            restoreMotion();
            mesh.instanceMatrix.array.set(matrices);
            if (saved) publish();
            mesh.instanceMatrix.clearUpdateRanges();
            mesh.instanceMatrix.needsUpdate = true;
            first = -Infinity;
            last = Infinity;
          };
        },
        refreshShadows(slots) {
          if (first > last) return;
          mesh.instanceMatrix.needsUpdate = true;
          for (const slot of slots) if (slot.key !== null && slot.key >= first - 25 && slot.key <= last + 25) slot.key = null;
          first = Infinity;
          last = -Infinity;
        }
      };
    }
    const lampOffset = 6.75, bulbOffset = 3.06;
    const poleFixtures = [], poleSpans = [];
    let poleRevision = 0;
    function registerPole(kind, root, value = null, bulb = null) {
      const fixture = { id: null, kind, root, x: 0, y: 0, s: 0, height: 0, value, bulb, active: false };
      poleFixtures.push(fixture);
      return fixture;
    }
    function placePole(f, index, x, y, s, height, active = true) {
      poleRevision++;
      f.id = (f.kind === "lamp" ? "l:" : "u:") + index;
      f.x = x;
      f.y = y;
      f.s = s;
      f.height = height;
      f.active = active;
      f.root.position.set(x, y, -s);
      f.root.quaternion.identity();
      f.root.visible = active;
      if (f.value) {
        f.value.disabled = !active;
        f.bulb.visible = active;
      }
    }
    function poleWireTip(p, drop, tip) {
      if (p.root) return tip.set(0, p.height - drop, 0).applyQuaternion(p.root.quaternion).add(p.root.position);
      return tip.set(p.x, p.y + p.height - drop, -p.s);
    }
    const wireTipA = V(), wireTipB = V();
    function syncPoleWires() {
      for (const span of poleSpans) {
        const { a, b, lines } = span;
        const live = a.active && !!b?.active;
        for (let j = 0; j < 2; j++) {
          const line = lines[j];
          line.visible = live;
          line.matrixWorldNeedsUpdate = true;
          if (!live) {
            line.matrix.identity();
            continue;
          }
          const drop = 0.4 * j, A = poleWireTip(a, drop, wireTipA), B = poleWireTip(b, drop, wireTipB);
          const shifted = A.x !== a.x || A.z !== -a.s || A.y !== a.y + (a.height - drop) || B.x !== b.x || B.z !== -b.s || B.y !== b.y + (b.height - drop);
          if (!endless && !shifted) {
            line.matrix.identity();
            continue;
          }
          let sag = 1;
          if (shifted) {
            const slack = Math.hypot(a.x - b.x, a.y - b.y, a.s - b.s) - A.distanceTo(B);
            const clearance = (A.y - a.y + B.y - b.y) / (a.height + b.height - 2 * drop);
            sag = max(0.22, min(2.6, 1 + 0.45 * slack)) * max(0.04, min(1, clearance));
          }
          const x = endless ? 0 : a.x, y = endless ? 0 : a.y + a.height - drop, z = endless ? 0 : -a.s;
          const dz = endless ? 36 : b.s - a.s;
          const tx = (A.x - B.x - (endless ? 0 : x - b.x)) / dz;
          const ty = (A.y - B.y - (endless ? 0 : sag * (y - (b.y + b.height - drop)))) / dz;
          const tz = (A.z - B.z) / dz;
          line.matrix.set(
            1,
            0,
            tx,
            A.x - x - tx * z,
            0,
            sag,
            ty,
            A.y - sag * y - ty * z,
            0,
            0,
            tz,
            A.z - tz * z,
            0,
            0,
            0,
            1
          );
        }
      }
    }
    function makeRallyFixtures() {
      const mast = new T.CylinderGeometry(0.07, 0.15, 7, 12), housing = new T.BoxGeometry(0.8, 0.14, 0.32);
      const lens = new T.SphereGeometry(0.21, 12, 8), baseBoom = lampOffset - bulbOffset;
      const lamps = Array.from({ length: 13 }, () => {
        const root = group(world), pole = piece(root, mast, poleMat);
        const arm = line3(root, [[0, -0.68, 0], [-baseBoom * 0.24, -0.22, 0], [-baseBoom * 0.67, 0.024, 0], [-baseBoom - 0.15, 0.06, 0]], 0.04, poleMat);
        const box = piece(root, housing, poleMat), bulb = piece(root, lens, white);
        bulb.scale.set(1.65, 0.53, 0.74);
        const value = new T.Vector4();
        allLamps.push(value);
        return { root, pole, arm, box, bulb, value, fixture: registerPole("lamp", root, value, bulb) };
      });
      const height = 7.6, wood = new T.CylinderGeometry(0.08, 0.14, height, 9);
      const cable = new T.TubeGeometry(new T.CatmullRomCurve3([V(), V(0, -1, -18), V(0, 0, -36)]), 10, 0.013, 3, false);
      const utilities = Array.from({ length: 11 }, () => {
        const root = group(world);
        piece(root, wood, poleMat, 0, height * 0.5, 0);
        const wires = [piece(world, cable, poleMat), piece(world, cable, poleMat)];
        for (const line of wires) line.matrixAutoUpdate = false;
        const span = { a: registerPole("wire", root), b: null, lines: wires };
        poleSpans.push(span);
        return { span };
      });
      function moveLamp(slot, i) {
        const { s, w: w2, index, active = true } = lampFixture(i), k = i % 2 === 0 ? -1 : 1;
        if (!active) {
          placePole(slot.fixture, i, 0, 0, s, 0, false);
          slot.value.set(0, 0, -s, -1);
          slot.index = i;
          return;
        }
        const off = lampOffset + outerWidening(s, k), boom = off - bulbOffset, h2 = 6.9 + fixtureNoise(index, 41) * 0.65;
        const { root, pole, arm, box, bulb, value } = slot;
        placePole(slot.fixture, i, roadX(s) + k * off, roadLevel(s, k * off), s, h2);
        pole.position.y = h2 * 0.5;
        pole.scale.y = h2 / 7;
        arm.position.y = h2;
        arm.scale.x = k * boom / baseBoom;
        box.position.set(-k * boom, h2, 0);
        bulb.position.set(-k * boom, h2 - 0.065, 0);
        bulb.material = lampEmitter(w2);
        value.set(root.position.x - k * boom, root.position.y + h2 - 0.12, -s, w2);
        slot.index = i;
      }
      function anchor(i) {
        const station = wireSite(i), s = station ?? -14 + 36 * i;
        const off = 6.89 + outerWidening(s, 1);
        return { s, x: roadX(s) + off, y: roadLevel(s, off), height, active: station !== null };
      }
      function moveUtility(slot, i) {
        const p = anchor(i);
        placePole(slot.span.a, i, p.x, p.y, p.s, height, p.active);
        slot.index = i;
      }
      function fill2(pool, mid, move) {
        const radius = pool.length >> 1;
        for (let i = mid - radius; i <= mid + radius; i++) {
          const slot = pool[(i % pool.length + pool.length) % pool.length];
          if (slot.index !== i) move(slot, i);
        }
      }
      let lampAt, wireAt;
      return (s) => {
        const i = lampSlot(s), j = Math.round((s + 14) / 36);
        if (i !== lampAt) {
          fill2(lamps, i, moveLamp);
          lampAt = i;
        }
        if (j !== wireAt) {
          fill2(utilities, j, moveUtility);
          wireAt = j;
          for (let k = 0; k < utilities.length; k++) {
            const slot = utilities[k], next = utilities[(k + 1) % utilities.length];
            slot.span.b = next.index === slot.index + 1 ? next.span.a : anchor(slot.index + 1);
          }
          syncPoleWires();
        }
      };
    }
    const moveFixtures = endless ? makeRallyFixtures() : null;
    function ensureFixtures(s) {
      if (moveFixtures) moveFixtures(s);
    }
    function sprintFixtures() {
      for (const [index, [s, k, w2]] of roadLamps.entries()) {
        const offset = lampOffset + outerWidening(s, k), boom = offset - bulbOffset;
        const p = group(world, roadX(s) + k * offset, roadLevel(s, k * offset), -s), h2 = 6.9 + rnd() * 0.65;
        piece(p, new T.CylinderGeometry(0.07, 0.15, h2, 12), poleMat, 0, h2 * 0.5, 0);
        line3(p, [[0, h2 - 0.68, 0], [-k * boom * 0.24, h2 - 0.22, 0], [-k * boom * 0.67, h2 + 0.024, 0], [-k * (boom + 0.15), h2 + 0.06, 0]], 0.04, poleMat);
        piece(p, new T.BoxGeometry(0.8, 0.14, 0.32), poleMat, -k * boom, h2, 0);
        const bulb = piece(p, new T.SphereGeometry(0.21, 12, 8), w2 ? amber : white, -k * boom, h2 - 0.065, 0);
        bulb.scale.set(1.65, 0.53, 0.74);
        const value = new T.Vector4(p.position.x - k * boom, p.position.y + h2 - 0.12, -s, w2);
        allLamps.push(value);
        placePole(registerPole("lamp", p, value, bulb), index, p.position.x, p.position.y, s, h2);
      }
      let previous = null;
      for (let s = -86; s < worldEnd - 12; s += 36) {
        const active = !(s > roadStation(103) && s < roadStation(203) || s > roadStation(1043) && s < roadStation(1148) || s > roadStation(1793) && s < roadStation(1898));
        const off = 6.89 + outerWidening(s, 1), x = roadX(s) + off, h2 = 7.6;
        const foot = roadLevel(s, off), top = foot + h2;
        const p = registerPole("wire", group(world));
        placePole(p, (s + 14) / 36, x, foot, s, h2, active);
        if (!active) {
          previous = null;
          continue;
        }
        piece(p.root, new T.CylinderGeometry(0.08, 0.14, h2, 9), poleMat, 0, h2 / 2, 0);
        if (previous) {
          const lines = [];
          for (let j = 0; j < 2; j++) {
            const a = previous.y + previous.height - 0.4 * j, b = top - 0.4 * j;
            const line = line3(world, [[previous.x, a, -previous.s], [(x + previous.x) / 2, (a + b) * 0.5 - 1, -(s + previous.s) / 2], [x, b, -s]], 0.013, poleMat, 10, 3);
            line.matrixAutoUpdate = false;
            lines.push(line);
          }
          poleSpans.push({ a: previous, b: p, lines });
        }
        previous = p;
      }
      syncPoleWires();
    }
    if (endless) ensureFixtures(0);
    else sprintFixtures();
    const updRoad = buildRoad(T, world, roadX, lightUniforms);
    const roadSurface = updRoad.surface;
    const kareliaWorld = createKareliaWorld({ T, world, lightUniforms, roadX, roadSurface, roadSlope, outerWidening });
    const updForest = buildForest(T, world, roadX, lightUniforms, outerWidening, roadSurface);
    const roadside = installDelineators(endless ? [] : layOutMarkers());
    roadside.ensure(0);
    function finishFlags() {
      const batch = [], ind = [], colors = [];
      function slab(x, y, z, w2, h2, d, r, g, b) {
        const geo2 = new T.BoxGeometry(w2, h2, d), start = batch.length / 3, ps = geo2.attributes.position;
        for (let j = 0; j < ps.count; j++) {
          batch.push(ps.getX(j) + x, ps.getY(j) + y, ps.getZ(j) + z);
          colors.push(r, g, b);
        }
        for (let j of geo2.index.array) ind.push(start + j);
        geo2.dispose();
      }
      for (let side of [-1, 1]) {
        const z = -finishStation, off = side * (roadSurface(-z, side).edge + 0.32);
        const x = roadX(-z) + off, y = roadLevel(-z, off);
        slab(x, y + 0.985, z, 0.048, 1.97, 0.048, 0.29, 0.26, 0.23);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 10; j++) {
          const c = (i + j) % 2 ? 0.91 : 0.028;
          slab(x + side * (i + 0.48) * 0.128, y + 0.75 + j * 0.128, z + 0.032 * sin(i * 1.7), 0.129, 0.129, 0.048, c, c, c);
        }
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(batch, 3));
      geo.setAttribute("albedo", new T.Float32BufferAttribute(colors, 3));
      geo.setIndex(ind);
      geo.computeVertexNormals();
      const mat = new T.ShaderMaterial({
        uniforms: lightUniforms,
        vertexShader: `attribute vec3 albedo;
 varying vec3 P,C,N;void main(){P=position;N=normal;C=albedo;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
        fragmentShader: WORLD_LIGHT + `varying vec3 P,C,N;void main(){gl_FragColor=vec4(winterFog(C*winterLight(P,normalize(N)),P),1.);}`
      });
      piece(world, geo, mat);
    }
    if (!endless) finishFlags();
    const poleImpacts = (() => {
      const fallen = /* @__PURE__ */ new Map(), moving = /* @__PURE__ */ new Map(), dirty = /* @__PURE__ */ new Set();
      const snow = (x, s) => roadSurface(s, x - roadX(s)).worldHeight;
      const axis = V();
      let revision = -1;
      function light(p, on) {
        if (p.value) {
          p.value.disabled = !on;
          p.bulb.visible = on;
        }
      }
      function upright(p) {
        p.root.position.set(p.x, p.y, -p.s);
        p.root.quaternion.identity();
        light(p, true);
        dirty.add(p.s);
      }
      function pose(p, f) {
        const t = min(1, f.age / f.duration);
        const swing = t * (0.66 + 0.34 * t);
        const tau = max(0, f.age - f.duration);
        const bounce = 0.052 * sin(PI * min(1, tau / 0.186));
        const shift = 1 - (1 - min(1, f.age / f.skidTime)) ** 2;
        p.root.position.set(p.x + f.sx * shift, mix(p.y, f.base, shift) + 0.24 * shift * (1 - shift), -p.s - f.ss * shift);
        p.root.quaternion.setFromAxisAngle(axis.set(-f.ds, 0, -f.dx), f.angle * swing - bounce);
        dirty.add(p.s);
      }
      function bind(clear) {
        revision = poleRevision;
        moving.clear();
        let wire = false;
        for (const p of poleFixtures) {
          if (!p.active) continue;
          const f = fallen.get(p.id);
          if (!f && !clear) continue;
          if (!f) upright(p);
          else {
            light(p, false);
            pose(p, f);
            if (f.age < f.duration + 0.19) moving.set(p, f);
          }
          if (p.kind === "wire") wire = true;
        }
        if (wire) syncPoleWires();
      }
      function ensure(s) {
        if (revision === poleRevision) return;
        if (endless) {
          for (const [id, f] of fallen) if (abs(f.s - s) > 1100) fallen.delete(id);
        }
        bind(false);
      }
      function knock(p, c, speed, side, normal, u2, v) {
        const direct = sat(normal / max(0.1, speed));
        const strength = (0.12 + 0.88 * smoothEdge(0, 22, speed)) * (0.4 + 0.6 * direct);
        const loss = (0.045 + 0.185 * direct) * (0.48 + 0.52 * smoothEdge(0, 18, speed));
        const vx = (u2 * sin(c.body) + v * cos(c.body)) / speed, vs = (u2 * cos(c.body) - v * sin(c.body)) / speed;
        const offset = (p.x - c.x) * vs - (p.s - c.s) * vx;
        const outward = Math.sign(p.x - roadX(p.s));
        const sign2 = abs(offset) > 0.08 ? Math.sign(offset) : (Math.sign(vs) || 1) * outward;
        const skew = 0.36 * sign2, norm = 1 / Math.hypot(1, skew);
        const dx = (vx + skew * vs) * norm, ds = (vs - skew * vx) * norm;
        const slide = 0.2 + min(2.6, 0.078 * speed) * (0.56 + 0.44 * direct);
        const eject = sign2 * driveClamp(1.71 - abs(offset), 0.24, 1.71);
        const sx = slide * vx + eject * vs, ss = slide * vs - eject * vx;
        const skidTime = driveClamp(5.3 / speed, 0.125, 0.54);
        const x = p.x + sx, s = p.s + ss;
        const base = snow(x, s) + 0.11;
        let grade = -1;
        for (const ratio of [0.25, 0.5, 0.75, 1]) {
          const r = p.height * ratio;
          grade = max(grade, (snow(x + dx * r, s + ds * r) + 0.085 - base) / r);
        }
        if (p.bulb) {
          const reach = p.bulb.position.x;
          const tx = x + dx * p.height + reach * (1 - dx * dx), ts = s + ds * p.height - reach * dx * ds;
          grade = max(grade, (snow(tx, ts) + 0.16 - base + reach * dx) / p.height);
        }
        const f = { s: p.s, dx, ds, sx, ss, skidTime, angle: PI / 2 - Math.atan(grade), base, age: 0, duration: 1.04 - 0.47 * strength };
        fallen.set(p.id, f);
        moving.set(p, f);
        light(p, false);
        dirty.add(p.s);
        if (c.crashing || c.polePower > 0 && c.poleAge < 0.29) return;
        registerImpact(c, "pole", side, speed * (0.26 + 0.74 * direct));
        c.u *= 1 - loss;
        c.v *= 1 - loss;
        c.polePower = strength;
        c.poleSide = side;
        c.poleAge = 0;
        c.impact = max(c.impact, 0.9 * strength);
      }
      function step(c, h2, oldX, oldS, oldBody, u2 = c.u, v = c.v) {
        if (c.polePower > 0) {
          c.poleAge += h2;
          if (c.poleAge >= 0.72) c.polePower = 0;
        }
        if (moving.size) {
          let wire = false;
          for (const [p, f] of moving) {
            f.age += h2;
            pose(p, f);
            if (p.kind === "wire") wire = true;
            if (f.age >= f.duration + 0.19) moving.delete(p);
          }
          if (wire) syncPoleWires();
        }
        if (c.crashed || c.crashing && c.crashAge > 0 || abs(c.x - roadX(c.s)) < 3) return;
        const speed = Math.hypot(u2, v);
        if (speed < 0.08) return;
        const samples = max(1, Math.ceil((h2 * speed + 2.55 * abs(c.body - oldBody)) / 0.095));
        for (const p of poleFixtures) {
          if (!p.active || abs(p.s - c.s) > 3.2 || abs(p.x - c.x) > 3.2 || fallen.has(p.id)) continue;
          const r = 0.17 + (p.kind === "lamp" ? 0.15 : 0.14);
          for (let i = 0; i <= samples; i++) {
            const t = i / samples, b = mix(oldBody, c.body, t), co = cos(b), si = sin(b);
            const dx = p.x - mix(oldX, c.x, t), ds = p.s - mix(oldS, c.s, t);
            const x = dx * co - ds * si, z = dx * si + ds * co;
            const bx = driveClamp(x, -0.705, 0.705), bz = driveClamp(z, -2.16, 2.13);
            const rx = x - bx, rz = z - bz, dd = rx * rx + rz * rz;
            if (dd > r * r) continue;
            const closing = dd > 1e-10 ? (v * rx + u2 * rz + (bz * rx - bx * rz) * c.yawRate) / sqrt(dd) : speed;
            knock(p, c, speed, driveClamp(x / 0.88, -1, 1), closing, u2, v);
            break;
          }
        }
      }
      function reset() {
        const restore = fallen.size > 0;
        fallen.clear();
        bind(restore);
      }
      function checkpoint() {
        const saved = structuredClone(fallen);
        return () => {
          fallen.clear();
          for (const [id, f] of saved) fallen.set(id, { ...f });
          bind(true);
        };
      }
      function shadowDirty(s) {
        for (const pos of dirty) if (abs(s - pos) < 34) return true;
        return false;
      }
      return { step, ensure, reset, checkpoint, shadowDirty, get fallen() {
        return fallen.size;
      }, presented() {
        dirty.clear();
      } };
    })();
    function installChevrons() {
      if (!endless) {
        const noop = () => {
        };
        return Object.assign(() => {
        }, { step: noop, reset: noop, checkpoint: () => noop });
      }
      const capacity = 4, sites = [], xyz = [], normals = [], face = [];
      function part(g, x, y, z, panel = false) {
        const p = g.attributes.position, n = g.attributes.normal;
        for (let j = 0; j < (g.index ? g.index.count : p.count); j++) {
          const i = g.index ? g.index.getX(j) : j;
          xyz.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z);
          normals.push(n.getX(i), n.getY(i), n.getZ(i));
          face.push(panel && n.getZ(i) > 0.99 ? 1 : 0);
        }
        g.dispose();
      }
      const shape = new T.Shape();
      shape.moveTo(-0.5, -0.47).lineTo(0.5, -0.47).quadraticCurveTo(0.54, -0.47, 0.54, -0.43).lineTo(0.54, 0.43).quadraticCurveTo(0.54, 0.47, 0.5, 0.47).lineTo(-0.5, 0.47).quadraticCurveTo(-0.54, 0.47, -0.54, 0.43).lineTo(-0.54, -0.43).quadraticCurveTo(-0.54, -0.47, -0.5, -0.47);
      part(new T.ExtrudeGeometry(shape, {
        depth: 0.016,
        curveSegments: 4,
        bevelThickness: 3e-3,
        bevelSize: 5e-3,
        bevelSegments: 2
      }).scale(0.56, 0.56, 1), 0, 0.91, 0.034, true);
      part(new T.CylinderGeometry(0.027, 0.031, 1.24, 12), 0, 0.48, 0);
      for (const y of [0.76, 1.06]) part(new T.BoxGeometry(0.44, 0.029, 0.022), 0, y, 0.021);
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
      geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
      geo.setAttribute("panel", new T.Float32BufferAttribute(face, 1));
      const turn = new T.InstancedBufferAttribute(new Float32Array(capacity), 1);
      geo.setAttribute("turn", turn);
      const mat = new T.ShaderMaterial({ uniforms: lightUniforms, vertexShader: LANTERN_VERTEX + `
 attribute float panel,turn;
 varying vec3 P,N,L;
 varying float frontPanel;
 void main(){
   P=(instanceMatrix*vec4(position,1.)).xyz;
   N=mat3(instanceMatrix)*normal;
   L=vec3(position.x*turn,position.y-.91,position.z)/.56;
   frontPanel=panel;
   gl_Position=projectionMatrix*viewMatrix*vec4(${lanternPoint("P")},1.);
 }`, fragmentShader: WORLD_LIGHT + `
 varying vec3 P,N,L;
 varying float frontPanel;
 void main(){
   vec3 n=normalize(N);
   float beam;
   vec3 irradiance=winterLightingParts(P,n,1.,0.,beam)+vec3(.007,.009,.014);
   vec2 xy=L.xy;
   float f=max(.0001,.55*max(fwidth(xy.x),fwidth(xy.y)));
   float d=abs(xy.x+1.01*abs(xy.y)-.19)-.18;
   float aa=max(.0001,.55*fwidth(d));
   float arrow=1.-smoothstep(-aa,aa,d);
   vec3 steel=vec3(.255,.274,.29);
   vec3 shade=steel*irradiance;
   if(frontPanel>.5){
     // The printed film points right in local space. The instance sign
     // reverses the print on a left bend without reversing the normals.
     vec3 ink=mix(vec3(.63,.006,.003),vec3(.83,.86,.89),arrow);
     vec3 toCar=normalize(car-P),offset=toCar-normalize(cameraPosition-P);
     float alignment=smoothstep(.22,.85,dot(n,toCar))/(1.+110.*dot(offset,offset));
     float cells=1.+.10*cos(870.*xy.x)*cos(870.*xy.y)*(1.-smoothstep(.001,.005,f));
     float reflex=alignment*cells*beam/(.005+beam);
     vec3 retro=mix(vec3(1.13,.007,.003),vec3(2.44,2.21,1.95),arrow);
     shade=ink*irradiance+retro*reflex;
     float bolt=length(vec2(abs(xy.x)-.48,xy.y));
     float screw=1.-smoothstep(.012-f,.012+f,bolt);
     shade=mix(shade,steel*irradiance,screw*(1.-smoothstep(.008,.025,f)));
   }
   float crust=.46+.005*sin(45.*xy.x)+.003*cos(92.*xy.x);
   float snow=smoothstep(crust-.004,crust+.006,xy.y);
   gl_FragColor=vec4(winterFog(mix(shade,vec3(.78,.82,.86)*irradiance,snow),P),1.);
 }` });
      const mesh = new T.InstancedMesh(geo, mat, capacity);
      mesh.name = "Breakaway bend chevrons";
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      world.add(mesh);
      const matrix = new T.Matrix4(), point = V(), scale = V(1, 1, 1);
      function write(i, x, y, z, q) {
        if (q.x * q.x + q.z * q.z > 0.06) {
          for (const a of [-0.305, 0, 0.305]) for (const b of [0.644, 0.91, 1.176]) for (const c of [0.01, 0.053]) {
            point.set(a, b, c).applyQuaternion(q);
            const s = -z - point.z, off = x + point.x - roadX(s);
            y = max(y, roadSurface(s, off).worldHeight - point.y - 4e-3);
          }
        }
        mesh.setMatrixAt(i, matrix.compose(point.set(x, y, z), q, scale));
      }
      const motion = makeMarkerMotion(sites, write, capacity);
      function publish() {
        mesh.count = sites.length;
        mesh.visible = mesh.count > 0;
        sites.forEach((p, i) => turn.setX(i, p.direction));
        turn.needsUpdate = mesh.instanceMatrix.needsUpdate = true;
        if (mesh.count) {
          mesh.computeBoundingSphere();
          mesh.boundingSphere.radius += 8;
        }
      }
      function place(b) {
        const side = b.outside, first = min(12, b.length * 0.16), last = min(74, b.length * 0.82);
        const eye = b.a - 30, eyeX = roadX(eye);
        for (let j = 0; j < capacity; j++) {
          let best, score = Infinity;
          const target = b.start + mix(first, last, j / (capacity - 1));
          for (let k = -10; k <= 10; k++) {
            const m = target + k * 0.5, s = roadStation(m);
            const off = side * (roadSurface(s, side).edge + (j === 0 ? 0.89 : 0.7)), x = roadX(s) + off;
            let cost = k * k * 2e-3;
            const near = lampSlot(s), line = Math.round((s + 14) / 36);
            for (let i = near - 1; i <= near + 1; i++) if ((i % 2 === 0 ? -1 : 1) === side)
              cost += 30 * max(0, 2.3 - abs(lampSite(i) - s)) ** 2;
            if (side === 1) for (let i = line - 1; i <= line + 1; i++) {
              const pole = wireSite(i);
              if (pole !== null) cost += 30 * max(0, 2.3 - abs(pole - s)) ** 2;
            }
            for (const tree of trunkBins.get(Math.floor(s / 8)) || []) {
              const gap = Math.hypot(tree.x - x, tree.s - s) - tree.radius;
              cost += 20 * max(0, 1.9 - gap) ** 2;
            }
            const prev = sites[j - 1];
            if (prev) {
              const projected = side * ((prev.x - eyeX) * (s - eye) / (prev.s - eye) - (x - eyeX));
              const width = 0.305 * (1 + (s - eye) / (prev.s - eye));
              cost += max(0, width + 0.18 - projected) ** 2 + 4 * max(0, 9 - (m - prev.m)) ** 2;
            }
            if (cost >= score) continue;
            score = cost;
            const look = roadStation(m - 42);
            best = {
              x,
              y: roadSurface(s, off).worldHeight,
              z: -s,
              s,
              m,
              direction: b.direction,
              yaw: Math.atan2(roadX(look) - x, s - look)
            };
          }
          sites.push(best);
        }
      }
      let cell, active = null;
      function ensureChevrons(s) {
        const key = Math.floor(s / 16);
        if (key === cell) return;
        cell = key;
        const centre = 16 * key + 8;
        const b = rally.bendsBetween(centre - 230, centre + 210).find((p) => p.afterStraight && p.a > centre - 192 && p.a + 74 < centre + 192);
        const id = b ? b.a : null;
        if (active === id) return;
        active = id;
        sites.length = 0;
        if (b) place(b);
        motion.reset();
        publish();
      }
      ensureChevrons.mesh = mesh;
      ensureChevrons.motion = motion;
      ensureChevrons.step = (car, h2) => {
        if (sites.length && motion.step(car, h2)) mesh.instanceMatrix.needsUpdate = true;
      };
      ensureChevrons.reset = () => {
        motion.reset();
        mesh.instanceMatrix.needsUpdate = true;
      };
      ensureChevrons.checkpoint = () => {
        const saved = { cell, active, sites: sites.slice(), matrices: mesh.instanceMatrix.array.slice() };
        const restore = motion.checkpoint();
        return () => {
          ({ cell, active } = saved);
          sites.splice(0, sites.length, ...saved.sites);
          restore();
          mesh.instanceMatrix.array.set(saved.matrices);
          publish();
        };
      };
      return ensureChevrons;
    }
    function skipDarkCabinLights(T2, root) {
      const chunk = T2.ShaderChunk.lights_fragment_begin;
      const guarded = chunk.replace(
        /(getDirectionalLightInfo\( directionalLight, directLight \);)([\s\S]*?RE_Direct\( directLight,[^;]*;)/,
        "$1\n if(any(notEqual(directLight.color,vec3(0.)))){\n$2\n }"
      );
      if (guarded === chunk) return;
      const seen = /* @__PURE__ */ new Set();
      root.traverse((o) => {
        if (!o.isMesh) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (!m.isMeshStandardMaterial || seen.has(m)) continue;
          seen.add(m);
          const original = m.onBeforeCompile, key = m.customProgramCacheKey();
          m.customProgramCacheKey = () => key + "-cabin-active-lights";
          m.onBeforeCompile = function(shader, renderer2) {
            original.call(this, shader, renderer2);
            shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_begin>", guarded);
          };
        }
      });
    }
    function cabinFinish(T2) {
      let seed = 807921;
      const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      function field(size) {
        const grid = Float32Array.from({ length: size * size }, () => rand() - 0.5);
        const mask = size - 1;
        return (a, b) => {
          const x = a * size, y = b * size, i = Math.floor(x), j = Math.floor(y);
          let u2 = x - i, v = y - j;
          u2 *= u2 * (3 - 2 * u2);
          v *= v * (3 - 2 * v);
          const r = (j & mask) * size, k = (j + 1 & mask) * size, l = i & mask, m = i + 1 & mask;
          return mix(mix(grid[r + l], grid[r + m], u2), mix(grid[k + l], grid[k + m], u2), v);
        };
      }
      function pack(N, H, G, wet, amount) {
        const out = new Uint8ClampedArray(4 * N * N), mask = N - 1;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          let i = y * N + x;
          out[4 * i] = 128 + amount * (H[y * N + (x + 1 & mask)] - H[y * N + (x - 1 & mask)]);
          out[4 * i + 1] = 128 + amount * (H[(y + 1 & mask) * N + x] - H[(y - 1 & mask) * N + x]);
          out[4 * i + 2] = 128 + G[i] * 127;
          out[4 * i + 3] = wet ? wet[i] * 255 : 0;
        }
        const t = new T2.DataTexture(new Uint8Array(out.buffer), N, N, T2.RGBAFormat);
        t.wrapS = t.wrapT = T2.RepeatWrapping;
        t.generateMipmaps = true;
        t.anisotropy = 4;
        t.minFilter = T2.LinearMipmapLinearFilter;
        t.magFilter = T2.LinearFilter;
        t.needsUpdate = true;
        return t;
      }
      function emboss() {
        const N = 512, M = 64, dots = Float32Array.from({ length: M * M * 3 }, rand);
        const H = new Float32Array(N * N), G = new Float32Array(N * N);
        const ripple = field(128), ripple2 = field(32);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          const i = y * N + x, u2 = x / N, v = y / N, n = ripple(u2, v), m = ripple2(u2, v);
          const a = M * u2 + 0.26 * n + 0.66 * m, b = M * v + 0.28 * ripple(v, u2) + 0.49 * ripple2(v, u2);
          const ax = Math.floor(a), ay = Math.floor(b);
          let d = 10, f = 10, k = 0;
          for (let j = ay - 1; j <= ay + 1; j++) for (let l = ax - 1; l <= ax + 1; l++) {
            const idx = 3 * ((j & 63) * M + (l & 63)), dx = l + dots[idx] - a, dy = j + dots[idx + 1] - b;
            let dd = dx * dx + dy * dy;
            if (dd < d) {
              f = d;
              d = dd;
              k = dots[idx + 2];
            } else if (dd < f) f = dd;
          }
          const edge = sqrt(f) - sqrt(d), lip = 1 - exp(-edge * 6);
          H[i] = 0.46 * lip - 0.24 * d + 0.23 * k + 0.19 * n + 0.128 * rand() - (rand() < 6e-3 ? 0.38 : 0);
          G[i] = 0.47 - 0.71 * lip + 0.72 * (k - 0.5) + 0.63 * n + 0.4 * m + 0.28 * (rand() - 0.5);
        }
        return pack(N, H, G, null, 245);
      }
      function wear() {
        const N = 1024, mask = N - 1, n = N * N;
        const H = new Float32Array(n), G = new Float32Array(n), wet = new Float32Array(n);
        const a = field(8), b = field(32), c = field(128), d = field(256);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
          let u2 = x / N, v = y / N, i = y * N + x;
          const low = a(u2, v), med = b(u2, v), fine = c(u2, v), high = d(u2, v);
          H[i] = 1.64 * low + 0.68 * med + 0.205 * fine + 0.081 * high + 0.043 * rand();
          G[i] = 0.78 * low + 0.58 * med + 0.33 * fine + 0.22 * high + 0.32 * (rand() - 0.5);
        }
        function dab(x, y, rx, ry, angle, depth, gloss, drop = 0) {
          const cc = cos(angle), ss = sin(angle), dx = max(1, Math.ceil(abs(rx * cc) + abs(ry * ss))), dy = max(1, Math.ceil(abs(ry * cc) + abs(rx * ss)));
          for (let j = Math.floor(y) - dy; j <= y + dy; j++) for (let k = Math.floor(x) - dx; k <= x + dx; k++) {
            const X = (cc * (k - x) + ss * (j - y)) / rx, Y = (cc * (j - y) - ss * (k - x)) / ry;
            let q = X * X + Y * Y;
            if (q > 1) continue;
            const i = (j & mask) * N + (k & mask), m = (1 - q) * (1 - q);
            H[i] += m * depth;
            G[i] += m * gloss;
            wet[i] = max(wet[i], m * drop);
          }
        }
        for (let i = 0; i < 207; i++) {
          let r = 3 + rand() ** 3 * 23;
          dab(rand() * N, rand() * N, r, r * (0.27 + 0.54 * rand()), rand() * PI, -r * (0.028 + 0.058 * rand()), rand() * 0.65 - 0.18);
        }
        for (let i = 0; i < 124; i++) {
          let x = rand() * N, y = rand() * N, t = (rand() - 0.5) * 0.81;
          for (let j = 0; j < 1 + rand() * 5; j++) {
            dab(x + rand() * 11, y + rand() * 6, 5 + rand() ** 2 * 46, 0.72 + rand() * 0.95, t + rand() * 0.09, -(0.08 + rand() * 0.135), -0.39 - rand() * 0.55);
          }
        }
        for (let i = 0; i < 450; i++) {
          const x = rand() * N, y = rand() * N;
          for (let j = 0; j < 7; j++) {
            const r = 1.2 + rand() ** 3 * 3.4;
            dab(x + rand() * 38, y + rand() * 14, r, r * (0.65 + 0.65 * rand()), rand() * PI, 0, 0, 0.62 + rand());
          }
        }
        return pack(N, H, G, wet, 194);
      }
      const micro = emboss(), macro = wear();
      const vary = `varying vec3 surfaceP,surfaceN;`;
      const common2 = `
 uniform sampler2D hideMap,wearMap;
 uniform vec4 finish;
 uniform vec3 touch;
 vec3 specNormal;
 float specStrength;
 uniform float specBase;
 // Blend the three projections in gradient space. All sizes are in metres.
 vec3 surfaceDetail(sampler2D pattern,vec3 p,vec3 w,out vec2 masks){
   vec4 a=texture2D(pattern,p.zy);
   vec4 b=texture2D(pattern,p.xz);
   vec4 c=texture2D(pattern,p.xy);
   masks=(a.ba*w.x+b.ba*w.y+c.ba*w.z);
   vec2 zero=vec2(128./255.);
   vec2 u=(a.rg-zero)*w.x,vv=(b.rg-zero)*w.y,t=(c.rg-zero)*w.z;
   return vec3(vv.x+t.x,u.y+t.y,u.x+vv.y)*2.;
 }
 float rub(vec3 p,vec3 extent){
   vec3 q=p/extent;
   return exp(-dot(q,q));
 }
 vec3 pinch(vec3 d,vec3 r,float depth){
   vec3 q=d/r;
   return (q/r)*(2.*depth*exp(-dot(q,q)));
 }
 `;
      const response = `
   vec3 p=surfaceP;
   vec3 w=abs(normalize(surfaceN)); w*=w;w*=w;w/=max(.001,w.x+w.y+w.z);
   vec2 microFinish,patina;
   vec3 fine=surfaceDetail(hideMap,p/finish.x,w,microFinish);
   vec3 aging=surfaceDetail(wearMap,p/.756+vec3(.143,.079,.32),w,patina);
   float hand=0.,damp=0.;
   vec3 compression=vec3(0.);
   #ifdef MOVING_TRIM
     float rimBand=smoothstep(.115,.155,length(p.xy));
     hand=touch.x*rimBand*exp(-pow(abs((abs(p.y)-.046)/.087),2.));
   #else
     // The pull, elbow rest and sill have contact polish. The upper
     // crash pad has a few shallow, oblique thumb-size impressions.
     hand=touch.x*(rub(p-vec3(-.386,.734,-.344),vec3(.055,.122,.114))+
          .68*rub(p-vec3(-.444,.906,-.183),vec3(.036,.054,.143))+
          .87*rub(p-vec3(-.412,.656,-.109),vec3(.058,.046,.179))+
          .72*rub(p-vec3(.324,.79,-.67),vec3(.14,.08,.063)));
     damp=touch.y*patina.y*(1.-smoothstep(.76,.889,p.y));
     compression=touch.z*(
       pinch(p-vec3(.399,.917,-.724),vec3(.016,.03,.014),.00073)+
       pinch(p-vec3(.423,.912,-.719),vec3(.008,.025,.013),.00031)+
       pinch(p-vec3(.696,.93,-.824),vec3(.043,.048,.024),.00086)+
       pinch(p-vec3(.561,.921,-.728),vec3(.026,.034,.011),.00032)+
       pinch(p-vec3(-.446,.916,-.377),vec3(.019,.013,.022),.00077)+
       pinch(p-vec3(-.444,.923,-.532),vec3(.017,.018,.009),.00052));
   #endif
   float polished=clamp(hand*(.88+.84*patina.x),0.,1.);
   vec3 g=finish.y*fine*(1.-.52*polished)+finish.z*aging+compression;
   roughnessFactor=clamp(roughnessFactor+
         finish.w*(1.34*(patina.x-.5)+.78*(microFinish.x-.5))-
         .105*polished-.24*damp,.235,.96);
   // Surface gradient in view space. The diffuse normal stays intact.
   vec3 dr=dFdx(-vViewPosition),ds=dFdy(-vViewPosition);
   vec3 ar=cross(ds,normal),as=cross(normal,dr);
   float area=dot(dr,ar);
   vec3 grad=(dot(dFdx(surfaceP),g)*ar+dot(dFdy(surfaceP),g)*as)*sign(area)/max(abs(area),1.e-10);
   specNormal=normalize(normal-grad);
   // Suppress the uniform sheen of a perfectly clean dielectric. The mask
   // describes the specular intensity of the grain and contact surfaces.
   float grainMask=clamp(1.0+.45*(.5-microFinish.x)+.9*(.5-patina.x),.55,1.45);
   specStrength=clamp(specBase*grainMask+.102*polished+.31*damp,.066,1.);
 `;
      const direct = T2.ShaderChunk.lights_physical_pars_fragment.replace(
        "vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );",
        `float specLit = min(1., max(0.,dot(specNormal,directLight.direction))/max(.00001,dotNL));
    float specView = smoothstep(0.,.04,dot(specNormal,geometryViewDir));
    vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, specNormal, material ) * specStrength * specLit * specView;`
      );
      function apply(m, params, contacts = [0, 0, 0], mobile = false, gloss = m.metalness > 0.3 ? 0.81 : mobile ? 0.52 : 0.325) {
        m.customProgramCacheKey = () => mobile ? "trimLocal5" : "trimFixed5";
        m.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, {
            specBase: { value: gloss },
            hideMap: { value: micro },
            wearMap: { value: macro },
            finish: { value: new T2.Vector4(...params) },
            touch: { value: new T2.Vector3(...contacts) }
          });
          shader.vertexShader = vary + "\n" + shader.vertexShader.replace(
            "#include <project_vertex>",
            "#include <project_vertex>\n" + (mobile ? "surfaceP=transformed;surfaceN=objectNormal;" : "surfaceP=(modelMatrix*vec4(transformed,1.)).xyz; surfaceN=mat3(modelMatrix)*objectNormal;")
          );
          shader.fragmentShader = (mobile ? "#define MOVING_TRIM\n" : "") + vary + "\n" + common2 + shader.fragmentShader.replace("#include <lights_physical_pars_fragment>", direct).replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + response);
        };
        return m;
      }
      return apply;
    }
    function mirrorOutline(side) {
      const s = new T.Shape();
      if (!side) {
        s.moveTo(-117, -27.5);
        s.bezierCurveTo(-60, -28.3, 60, -28.3, 117, -27.5);
        s.bezierCurveTo(127, -27.4, 132, -23.5, 133, -16);
        s.bezierCurveTo(134.3, -5, 133.7, 7, 131, 16);
        s.bezierCurveTo(128.8, 24.6, 123, 27, 114, 27.2);
        s.bezierCurveTo(52, 28.5, -52, 28.5, -114, 27.2);
        s.bezierCurveTo(-123, 27, -128.8, 24.6, -131, 16);
        s.bezierCurveTo(-133.7, 7, -134.3, -5, -133, -16);
        s.bezierCurveTo(-132, -23.5, -127, -27.4, -117, -27.5);
      } else {
        s.moveTo(-73, -43.8);
        s.bezierCurveTo(-24, -45, 33, -45, 69, -43.7);
        s.bezierCurveTo(83, -43.2, 90, -39.2, 91.7, -27);
        s.bezierCurveTo(93.7, -13, 94, 5, 91.9, 17);
        s.bezierCurveTo(89.3, 34.4, 81, 39, 66, 40.5);
        s.bezierCurveTo(30, 44.1, -28, 45.8, -67, 44.6);
        s.bezierCurveTo(-81.3, 44.2, -85, 41.2, -87.5, 28);
        s.bezierCurveTo(-90.7, 12, -92.1, -7, -92.8, -26);
        s.bezierCurveTo(-93.1, -39, -86.9, -43.4, -73, -43.8);
      }
      const path = s.getPoints(10);
      path.pop();
      if (side < 0) {
        path.reverse();
        for (const p of path) p.x = -p.x;
      }
      return path;
    }
    function mirrorMould(parent, material, name, path, rings, cap = false) {
      const pts = [], indices = [], n = path.length;
      const rx = Math.max(...path.map((p) => Math.abs(p.x))), ry = Math.max(...path.map((p) => Math.abs(p.y)));
      for (const [z, w2, h2, cx = 0, cy = 0] of rings) {
        const start = pts.length / 3;
        for (let j = 0; j < n; j++) {
          const a = start + j, b = start + (j + 1) % n, p = path[j];
          pts.push(1e-3 * (cx + w2 * p.x / rx), 1e-3 * (cy + h2 * p.y / ry), 1e-3 * z);
          if (start) indices.push(a - n, b - n, a, b - n, b, a);
        }
      }
      if (cap) for (let i = 1; i < n - 1; i++) indices.push(0, i + 1, i);
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const part = piece(parent, geo, material);
      part.name = name;
      return part;
    }
    function mirrorFace(parent, material, path, z, side) {
      const shape = new T.Shape(path.map((p) => p.clone().multiplyScalar(1e-3)));
      const geo = new T.ShapeGeometry(shape), { position, uv } = geo.attributes;
      const midX = 0.5 - 0.237 * side, midY = side ? 0.429 : 0.538;
      const w2 = side ? 0.186 : 0.267, h2 = side ? 0.089 : 0.0564;
      const covX = side ? 0.301 : 0.5, covY = side ? 0.54 : 0.38;
      for (let i = 0; i < position.count; i++)
        uv.setXY(i, midX - covX * position.getX(i) / w2, midY + covY * position.getY(i) / h2);
      const glass = piece(parent, geo, material, 0, 0, z);
      glass.userData.reflect = true;
      glass.name = side ? "Door mirror glass" : "Interior mirror glass";
      return glass;
    }
    function mirrorFoot(c, assembly, k, black, rubber, trim) {
      const doorX = k < 0 ? -0.491 : 1.142;
      const sail = group(c, doorX, 0, 0);
      sail.rotation.y = -k * Math.PI / 2;
      const flushEdge = new T.CubicBezierCurve(
        new T.Vector2(0.915, 1.067),
        new T.Vector2(0.993, 0.981),
        new T.Vector2(0.959, 0.945),
        new T.Vector2(0.837, 0.943)
      );
      const edge = flushEdge.getPoints(32);
      const shape = new T.Shape();
      shape.moveTo(-k * 1.055, 0.928);
      for (const p of edge) shape.lineTo(-k * p.x, p.y);
      shape.lineTo(-k * 0.837, 0.928);
      shape.closePath();
      const cover2 = new T.ExtrudeGeometry(shape, {
        depth: 0.012,
        bevelThickness: 4e-3,
        bevelSize: 32e-4,
        bevelSegments: 5
      });
      const pos = cover2.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i), z = pos.getZ(i);
        const t = T.MathUtils.smoothstep(y, 0.944, 1.022);
        pos.setZ(i, z + t * (0.011 + 0.33 * z));
      }
      cover2.computeVertexNormals();
      const plate = piece(sail, cover2, rubber, 0, 0, -5e-3);
      plate.name = "Door mirror \u2022 sail";
      const pad = group(assembly, doorX, 0, 0);
      pad.rotation.y = k * Math.PI / 2;
      function section(coords) {
        const outline = coords.getPoints(8);
        outline.pop();
        if (k < 0) {
          outline.reverse();
          for (const p of outline) p.x = -p.x;
        }
        return outline;
      }
      const tri = new T.Shape();
      tri.moveTo(-0.92, -1);
      tri.lineTo(0.92, -1);
      tri.quadraticCurveTo(1, -1, 0.935, -0.897);
      tri.lineTo(-0.505, 0.95);
      tri.quadraticCurveTo(-0.576, 1.04, -0.621, 0.904);
      tri.lineTo(-0.995, -0.82);
      tri.quadraticCurveTo(-1, -1, -0.92, -1);
      const flange = section(tri);
      mirrorMould(pad, black, "Door gasket", flange, [
        [-3, 86, 75, k * 956, 1009],
        [1, 86, 75, k * 956, 1009],
        [4, 84, 73, k * 956, 1009]
      ], true);
      mirrorMould(pad, rubber, "Mirror mounting plate", flange, [
        [3, 84, 73, k * 956, 1009],
        [7, 83, 72, k * 956, 1009],
        [10, 81, 69, k * 956, 1008],
        [11, 76, 64, k * 956, 1006],
        [11.3, 1, 1, k * 948, 992]
      ], true);
      const root = new T.Shape();
      root.moveTo(-0.86, -1);
      root.lineTo(0.66, -1);
      root.bezierCurveTo(0.97, -0.99, 1, -0.72, 0.995, -0.38);
      root.bezierCurveTo(0.99, 0.31, 0.52, 0.954, -0.09, 0.995);
      root.bezierCurveTo(-0.62, 1.04, -0.89, 0.78, -0.946, 0.22);
      root.lineTo(-1, -0.795);
      root.quadraticCurveTo(-1, -1, -0.86, -1);
      const wedge = section(root);
      mirrorMould(pad, trim, "Fixed mirror pedestal", wedge, [
        [6, 58, 43, k * 943, 990],
        [11, 56, 42.5, k * 942, 990.5],
        [15, 53, 41, k * 940, 991],
        [18, 51, 40, k * 939, 991.5],
        [19.1, 50, 39.2, k * 939, 992]
      ], true);
      mirrorMould(pad, black, "Pivot joint", wedge, [
        [18, 50.4, 39.5, k * 939, 992],
        [19.7, 49.8, 39, k * 939, 992],
        [21, 50, 39.5, k * 938, 992]
      ]);
      mirrorMould(pad, trim, "Folding shell shoulder", wedge, [
        [20.4, 50, 39.5, k * 938, 992],
        [21.5, 51.2, 40.5, k * 937, 992],
        [27, 47, 41, k * 938, 992.5],
        [35, 44, 43, k * 938, 994],
        [44, 40, 47, k * 937, 998],
        [51, 37, 51.5, k * 937, 1002.5],
        [62, 34, 54, k * 934, 1006],
        [77, 31, 49, k * 930, 1009],
        [87, 25, 42, k * 924, 1011]
      ], true);
      mirrorMould(pad, rubber, "Lower return under the rim", mirrorOutline(0), [
        [10, 47, 4.2, k * 936, 951],
        [22, 48, 4.6, k * 932, 951.5],
        [45, 47, 4.9, k * 927, 952],
        [69, 42, 4.7, k * 921, 953.3],
        [88, 30, 3.8, k * 916, 955.5]
      ], true);
    }
    function addMirrorWeather(T2, m, panel, k, finish, lightUniforms2) {
      let seed = k < 0 ? 1387045 : 80513;
      const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      const scope = (a, b) => a + (b - a) * rand();
      const tau = Math.PI * 2, sin2 = Math.sin, cos2 = Math.cos, clamp2 = (x) => Math.max(0, Math.min(1, x));
      const panelZ = panel.position.z;
      panel.geometry.computeBoundingBox();
      const bounds = panel.geometry.boundingBox, hw = 0.5 * (bounds.max.x - bounds.min.x), hh = 0.5 * (bounds.max.y - bounds.min.y);
      const old = panel.material;
      const add = (name, g, mat) => {
        const mesh = new T2.Mesh(g, mat);
        mesh.name = name;
        mesh.receiveShadow = mesh.castShadow = true;
        m.add(mesh);
        return mesh;
      };
      const W = 512, H = 256, heights = new Float32Array(W * H), rgba = new Uint8ClampedArray(W * H * 4);
      function drop(x, y, r, stretch, lean, amp) {
        const R = r * stretch, phase = rand() * tau;
        const left = Math.max(0, Math.floor((x - 1.6 * r + hw) * W / (2 * hw)));
        const right = Math.min(W - 1, Math.ceil((x + 1.6 * r + hw) * W / (2 * hw)));
        const bottom = Math.max(0, Math.floor((y - 1.18 * R + hh) * H / (2 * hh)));
        const top = Math.min(H - 1, Math.ceil((y + 1.18 * R + hh) * H / (2 * hh)));
        for (let j = bottom; j <= top; j++) {
          const v = ((j + 0.5) * hh * 2 / H - hh - y) / R;
          for (let i = left; i <= right; i++) {
            const u2 = ((i + 0.5) * hw * 2 / W - hw - x) / r - v * lean;
            const z = 1 - v * v - u2 * u2 * (1 + 0.29 * v + 0.13 * sin2(3 * v + phase) + 0.075 * cos2(7 * u2 + v));
            if (z <= 0) continue;
            const h2 = amp * r * z * (1.16 - 0.16 * z);
            const index = i + j * W;
            heights[index] = Math.max(heights[index], h2);
          }
        }
      }
      for (let i = 0; i < 237; i++) {
        const edge = rand();
        let x = scope(-hw, hw), y = scope(-hh, hh);
        if (edge < 0.25) x = k * (hw - 0.033 * rand() ** 1.5);
        else if (edge < 0.46) y = hh - 0.025 * rand() ** 1.35;
        const r = 33e-5 + 173e-5 * rand() ** 3;
        const lean = scope(-0.35, 0.16) * k;
        drop(x, y, r, scope(0.82, 1.42), lean, scope(0.21, 0.56));
        if (r > 12e-4 && rand() < 0.37) {
          drop(x + lean * r, y + r * 1.28, r * 0.55, scope(1.34, 2.1), lean * 0.58, 0.4);
          drop(x + scope(-1.7, 1.7) * r, y + scope(1.7, 3.8) * r, r * 0.28, 1.16, -lean, 0.34);
        }
      }
      const shellSeed = seed;
      seed = k < 0 ? 839273 : 682101;
      const salt = new Float32Array(W * H), mist = new Float32Array(W * H);
      const residue = new Uint8ClampedArray(W * H * 4);
      function stain(x, y, rx, ry, angle, power, irregularity) {
        const c = cos2(angle), s = sin2(angle), phase = rand() * tau;
        const dx = Math.abs(c * rx) + Math.abs(s * ry), dy = Math.abs(c * ry) + Math.abs(s * rx);
        const left = Math.max(0, Math.floor((x - 1.42 * dx + hw) * W / (2 * hw)));
        const right = Math.min(W - 1, Math.ceil((x + 1.42 * dx + hw) * W / (2 * hw)));
        const bottom = Math.max(0, Math.floor((y - 1.42 * dy + hh) * H / (2 * hh)));
        const top = Math.min(H - 1, Math.ceil((y + 1.42 * dy + hh) * H / (2 * hh)));
        for (let j = bottom; j <= top; j++) for (let i = left; i <= right; i++) {
          const X = (i + 0.5) * 2 * hw / W - hw - x, Y = (j + 0.5) * 2 * hh / H - hh - y;
          const u2 = (c * X + s * Y) / rx, v = (-s * X + c * Y) / ry;
          const a = sin2(4.6 * u2 + phase + cos2(6 * v)), b = sin2(9.7 * v - 2 * u2 + phase), e = cos2(17 * u2 + 13 * v - phase);
          const d = Math.hypot(u2, v) + irregularity * (0.116 * a + 0.064 * b + 0.034 * e);
          if (d > 1.3) continue;
          const line = Math.exp(-((d - 0.925) ** 2) / 0.022);
          const grain = 0.76 + 0.13 * e + 0.21 * rand(), body = clamp2((1.012 - d) * 3.1);
          const amount = power * grain * (0.19 * body + line * clamp2(0.46 + 0.49 * b + 0.37 * a));
          const n = j * W + i;
          salt[n] = Math.max(salt[n], amount);
          mist[n] = Math.max(mist[n], power * body * (0.55 + 0.25 * a + 0.2 * b) * grain);
        }
      }
      for (let i = 0; i < 33; i++) {
        const x = k * scope(-0.072, 0.09), y = scope(-0.048, 0.025);
        const r = scope(22e-4, 0.0108), tilt2 = k * scope(-0.2, 0.46);
        stain(x, y, r, r * scope(0.61, 1.9), tilt2, scope(0.23, 0.71), 1);
      }
      for (const [x, y, rx, ry, tilt2, opacity] of [
        [0.055, -0.032, 0.044, 0.019, -0.17, 0.73],
        [0.079, -4e-3, 0.016, 0.045, -0.26, 0.51],
        [0.017, -0.018, 0.032, 6e-3, 0.37, 0.45],
        [-0.045, -0.04, 0.041, 0.013, 0.26, 0.56],
        [0.026, -0.036, 0.031, 9e-3, -0.15, 0.42],
        [-0.021, -0.015, 7e-3, 0.021, 0.34, 0.52]
      ]) stain(k * x + scope(-3e-3, 3e-3), y, rx, ry, k * tilt2, opacity, 1.35);
      const beads = [
        [68, -25, 3.8, 1.24, 17, 1],
        [42, -12, 3.2, 1.18, 11, 0],
        [22, -33, 3.7, 1.23, 8, 1],
        [-12, -19, 2.7, 1.08, 14, 0],
        [-46, -28, 2.9, 1.17, 6, 0],
        [-61, 5, 2.4, 1.02, 0, 1],
        [62, 8, 3, 1.24, 12, 0],
        [31, 21, 2.55, 1.1, 0, 1],
        [5, 4, 2.3, 1.06, 5, 0],
        [81, -6, 2.8, 1.14, 8, 0],
        [-31, 18, 2.3, 1.11, 4, 0],
        [46, -34, 2.1, 1.09, 0, 0]
      ];
      for (const [X, Y, R, stretch, L, pair] of beads) {
        const x = k * X * 1e-3 + scope(-35e-4, 35e-4), y = Y * 1e-3 + scope(-22e-4, 22e-4);
        const r = R * 1e-3 * scope(0.92, 1.09), length = L * 1e-3;
        const lean = -k * scope(0.14, 0.46);
        drop(x, y, r, stretch, lean * 0.57, scope(0.52, 0.71));
        if (pair) drop(x + k * r * 0.95, y + r * 0.48, r * 0.78, 1.13, -lean * 0.4, 0.54);
        if (length > 0) {
          const wave = rand() * tau;
          for (let d = r * 0.52; d < length; d += 48e-5) {
            const f = d / length, z = wave + f * 7.7;
            const dx = d * lean + 4e-4 * sin2(z) + 13e-5 * sin2(z * 2.7);
            const breadth = (0.15 + 0.45 * (1 - f) ** 3 + 0.06 * cos2(z)) * r;
            drop(x + dx, y + d, breadth, 1.68, lean * 0.3, 0.24 + 0.19 * (1 - f));
          }
          stain(x + lean * length * 0.4, y + length * 0.43, r * 0.92, length * 0.72, -lean * 0.91, 0.72, 0.95);
          drop(x + lean * (length + 2e-3), y + length + 22e-4, r * 0.27, 1.13, lean, 0.42);
        }
        for (let i = 0; i < 4; i++) {
          const a = tau * rand(), dist = r * scope(1.38, 3.89);
          drop(x + dist * cos2(a), y + dist * sin2(a), r * scope(0.15, 0.43), scope(0.83, 1.41), lean, 0.45);
        }
      }
      for (let i = 0; i < 180; i++) {
        const q = i / 180;
        const r = 11e-4 + 74e-5 * sin2(q * 37) + 28e-5 * sin2(q * 71 + 2);
        if (r > 64e-5) drop(k * (q - 0.5) * 0.167, -hh + 39e-5, r * 1.6, 0.93, 0.12, 0.43);
        if (q < 0.62 && r > 1e-3) drop(k * (hw - 34e-5), -0.037 + q * 0.087, 0.58 * r, 1.92, -0.1, 0.38);
      }
      seed = shellSeed;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const index = j * W + i, h2 = heights[index];
        const nx = heights[j * W + Math.max(i - 1, 0)] - heights[j * W + Math.min(i + 1, W - 1)];
        const ny = heights[Math.max(j - 1, 0) * W + i] - heights[Math.min(j + 1, H - 1) * W + i];
        const cover2 = clamp2(0.19 * (Math.abs(nx) + Math.abs(ny)) / 19e-5 + h2 / 165e-6);
        rgba[index * 4] = 128 + 125 * nx * W / (4 * hw);
        rgba[index * 4 + 1] = 128 + 125 * ny * H / (4 * hh);
        rgba[index * 4 + 2] = 255 * h2 / 167e-5;
        rgba[index * 4 + 3] = 255 * cover2;
        const steep = Math.hypot(nx * W / (4 * hw), ny * H / (4 * hh));
        residue[index * 4] = 255 * salt[index];
        residue[index * 4 + 1] = 255 * mist[index];
        residue[index * 4 + 2] = 255 * cover2 * clamp2(steep * 1.52) * clamp2(1.15 - h2 / 94e-5);
        residue[index * 4 + 3] = 255 * clamp2(steep);
      }
      function data(bytes, name) {
        const map = new T2.DataTexture(new Uint8Array(bytes.buffer), W, H, T2.RGBAFormat);
        map.name = name + (k < 0 ? " \u2022 driver" : " \u2022 passenger");
        map.generateMipmaps = true;
        map.minFilter = T2.LinearMipmapLinearFilter;
        map.magFilter = T2.LinearFilter;
        map.anisotropy = 4;
        map.needsUpdate = true;
        return map;
      }
      const surface = new T2.MeshStandardMaterial({
        map: old.map,
        color: old.color.clone(),
        roughness: 0.27,
        metalness: 0,
        roughnessMap: data(rgba, "Mirror \u2022 liquid profile"),
        metalnessMap: data(residue, "Mirror \u2022 evaporation and contact")
      });
      surface.name = "Cold coated side glass";
      surface.customProgramCacheKey = () => "wetMirrorGlass-v7-" + k + "-" + hw + "-" + hh;
      surface.onBeforeCompile = (shader) => {
        shader.vertexShader = "varying vec2 mirrorMm;\n" + shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nmirrorMm=position.xy;"
        );
        shader.fragmentShader = `
      const vec2 mirrorSize=vec2(${hw},${hh});
      varying vec2 mirrorMm;
    ` + shader.fragmentShader.replace("#include <roughnessmap_fragment>", "float roughnessFactor=roughness;").replace("#include <metalnessmap_fragment>", "float metalnessFactor=metalness;").replace("#include <map_fragment>", `
        vec2 wetUV=.5+.5*mirrorMm/mirrorSize;
        vec4 cap=texture2D(roughnessMap,wetUV,-.37);
        vec4 traceWater=texture2D(metalnessMap,wetUV,-.28);
        vec2 slope=(cap.rg-vec2(128./255.))*2.04;
        vec3 plainMirror=texture2D(map,vMapUv).rgb;
        vec3 glassTint=diffuseColor.rgb;
        diffuseColor.rgb=vec3(0.);
      `).replace("#include <normal_fragment_maps>", `
        #include <normal_fragment_maps>
        // Use the physical panel axes, since the reflected camera crop is
        // mirrored horizontally and has a different aspect from the panel.
        vec3 xAxis=normalize(dFdx(-vViewPosition)*dFdy(mirrorMm.y)-
                             dFdy(-vViewPosition)*dFdx(mirrorMm.y));
        vec3 yAxis=normalize(cross(normal,xAxis));
        vec3 capN=normalize(normal+slope.x*xAxis+slope.y*yAxis);
        vec3 incident=-normalize(vViewPosition);
        vec3 transmitted=refract(incident,capN,1./1.333);
        vec3 flatRay=refract(incident,normal,1./1.333);
        vec3 bend=transmitted-flatRay;
        vec2 delta=vec2(dot(bend,xAxis),dot(bend,yAxis));
        // The reflected scene is far behind the small water lens. Sample a
        // wide ray bundle so the treeline can be inverted inside the bead,
        // even at the bottom of the reflected road. All taps use the live map.
        vec2 offset=delta*vec2(-.66,2.11)/(1.+1.47*length(delta));
        vec2 samplePoint=clamp(vMapUv+offset,vec2(.002),vec2(.998));
        vec3 refracted=texture2D(map,samplePoint).rgb;
        vec3 peripheral=texture2D(map,clamp(samplePoint+.23*offset,vec2(.002),vec2(.998))).rgb;
        refracted=mix(refracted,peripheral,.22);
        float coverage=smoothstep(.014,.69,cap.a);
        float fresnelWet=.0204+.9796*pow(1.-clamp(dot(-incident,capN),0.,1.),5.);
        float edgeDistance=min(mirrorSize.x-abs(mirrorMm.x),mirrorSize.y-abs(mirrorMm.y));
        float seal=.83+.17*smoothstep(.0001,.0036,edgeDistance);
        // Deposits scatter the reflection and absorb a little more blue.
        vec3 softMirror=.25*(
          texture2D(map,vMapUv+vec2(.005,.021)).rgb+
          texture2D(map,vMapUv-vec2(.005,.021)).rgb+
          texture2D(map,vMapUv+vec2(.009,-.013)).rgb+
          texture2D(map,vMapUv-vec2(.009,-.013)).rgb);
        float deposits=clamp(.91*traceWater.r+.33*traceWater.g,0.,1.);
        vec3 stained=mix(plainMirror,softMirror,clamp(.51*traceWater.g+.24*deposits,0.,.61));
        stained*=vec3(1.)-vec3(.39,.46,.54)*deposits;
        float contact=clamp(.49*traceWater.b+.12*traceWater.a,0.,.64);
        vec3 returningRay=mix(stained,refracted*(1.-fresnelWet),coverage)
                          *glassTint*seal*(1.-contact);
        normal=capN;
        // The roughness floor broadens subpixel glints while lamp intensity,
        // angle of incidence and occlusion remain controlled by the scene.
        roughnessFactor=mix(.32,.204,cap.b);
      `).replace(
          "vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;",
          "vec3 outgoingLight=returningRay+reflectedLight.directSpecular*(.016+.47*coverage);"
        );
      };
      panel.material = surface;
      panel.userData.reflect = true;
      const verts = [], colors = [], faces = [];
      const source = new T2.IcosahedronGeometry(1, 1);
      const samples = source.attributes.position;
      function crust(x, y, z, rx, ry, rz, rot, tone) {
        const phase = tau * rand(), c = cos2(rot), s = sin2(rot);
        for (let i = 0; i < samples.count; i++) {
          const a = samples.getX(i), b = samples.getY(i), d = samples.getZ(i);
          const n = 1 + 0.113 * sin2(a * 7 + b * 4 + phase) * cos2(d * 3 - b * 5) + 0.095 * cos2(a * 3 + d * 6 + phase * 2);
          const X = rx * (a + 0.088 * b * d) * n, Y = ry * (b + 0.16 * a * d) * n;
          const vx = x + c * X - s * Y, vy = y + s * X + c * Y, vz = z + rz * d * n;
          const tint = tone * (0.84 + 0.16 * b) * (0.94 + 0.06 * n);
          faces.push(verts.length / 3);
          verts.push(vx, vy, vz);
          colors.push(tint * 0.952, tint * 0.973, tint);
        }
      }
      function deposit(x, y, z, angle, length, thickness, depth) {
        const c = cos2(angle), s = sin2(angle);
        const count = Math.ceil(length / (thickness * 1.5)) + 2;
        for (let i = 0; i < count; i++) {
          let f = i / (count - 1), along = (f - 0.5) * length;
          let radius = thickness * (0.54 + 0.46 * sin2(Math.PI * f)) * scope(0.78, 1.17);
          const spread = thickness * scope(-0.34, 0.34);
          const X = x + c * along - s * spread, Y = y + s * along + c * spread;
          crust(
            X,
            Y,
            z + scope(-0.23, 0.17) * depth,
            scope(1.07, 1.91) * radius,
            radius,
            depth * scope(0.73, 1.21),
            angle + scope(-0.29, 0.29),
            scope(0.48, 0.69)
          );
          if (rand() < 0.74) {
            const t = radius * scope(0.37, 0.84);
            crust(X + scope(-1, 1) * radius, Y + scope(-0.9, 0.45) * radius, z + 0.55 * depth, t * 1.26, t, t, angle, scope(0.47, 0.67));
          }
        }
      }
      const sideShift = scope(-5e-3, 5e-3);
      deposit(k * (0.054 + sideShift), 0.0583, 0.014, -0.072 * k, 0.052, 46e-4, 0.011);
      deposit(k * (0.015 + sideShift), 0.0601, 0.01, -0.041 * k, 0.018, 22e-4, 68e-4);
      deposit(-k * scope(0.033, 0.061), 0.0601, 0.019, 0, 0.022, 26e-4, 6e-3);
      deposit(k * 0.089, 0.054, 0.024, -k * 0.39, 0.016, 39e-4, 68e-4);
      deposit(k * 0.058, 0.0575, 0.033, -0.095 * k, 0.039, 38e-4, 55e-4);
      deposit(-k * 0.029, 0.06, 0.033, 3e-3 * k, 0.014, 21e-4, 42e-4);
      deposit(k * scope(0.045, 0.056), 0.0438, panelZ + 4e-4, -0.073 * k, 0.04, 211e-5, 174e-5);
      deposit(k * 0.077, 0.0402, panelZ, -0.22 * k, 0.01, 151e-5, 173e-5);
      deposit(-k * scope(0.015, 0.048), hh + 13e-4, panelZ, -0.02, 0.016, 156e-5, 141e-5);
      deposit(k * 0.1073, 0.021, 0.016, Math.PI * 0.5, 0.03, 348e-5, 67e-4);
      deposit(k * 0.108, 5e-3, 0.031, Math.PI * 0.5, 0.012, 228e-5, 57e-4);
      deposit(k * 0.0927, 0.022, panelZ - 43e-5, Math.PI * 0.5, 0.018, 205e-5, 192e-5);
      deposit(k * (hw + 17e-4), -9e-3, panelZ - 5e-4, Math.PI * 0.5, 9e-3, 148e-5, 143e-5);
      source.dispose();
      const snowGeo = new T2.BufferGeometry();
      snowGeo.setAttribute("position", new T2.Float32BufferAttribute(verts, 3));
      snowGeo.setAttribute("color", new T2.Float32BufferAttribute(colors, 3));
      snowGeo.setIndex(faces);
      snowGeo.computeVertexNormals();
      const powder = finish(
        new T2.MeshStandardMaterial({ color: 16777215, roughness: 0.798, vertexColors: true }),
        [0.043, 0.095, 0.045, 0.153],
        [0, 0, 0],
        false,
        0.33
      );
      add("Wind-packed snow on mirror shell", snowGeo, powder);
    }
    const slushLimit = 384, waterLineLimit = 2400;
    function makeGlassSnow(rubber, collected) {
      const patches = [], lines = [];
      const gates = [{}, {}];
      let seed, autoAt;
      const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      function reset() {
        seed = 130419;
        autoAt = Infinity;
        patches.length = lines.length = 0;
        for (const g of gates) Object.assign(g, { last: -10, ready: true, peak: 0, time: Infinity });
      }
      function checkpoint() {
        const snap = structuredClone({ seed, autoAt, gates, patches, lines });
        return () => {
          const q = structuredClone(snap);
          seed = q.seed;
          autoAt = q.autoAt;
          for (const [a, b] of [[gates, q.gates], [patches, q.patches], [lines, q.lines]]) {
            a.length = 0;
            for (const item of b) a.push(item);
          }
        };
      }
      function put(pane, t, x, y, r, side) {
        if (patches.length >= slushLimit) return;
        const f = rand(), phase = rand() * 6.283185;
        patches.push({
          pane,
          start: t,
          x,
          y,
          anchorX: x,
          anchorY: y,
          r,
          side,
          dryAt: 22 + f * 4 + min(3, r * 120),
          ice: pane ? 0 : 1,
          vx: 0,
          vy: 0,
          phase,
          spread: 0.66 + 0.67 * rand(),
          wander: rand() * PI * 2,
          mobility: 0.68 + 0.7 * rand(),
          bead: (pane ? 1 : 0.79) * min(58e-4, r * (0.27 + 0.12 * rand()))
        });
      }
      function scatter(t, side, amount) {
        const load = smoothEdge(0.14, 0.81, amount);
        const clusters = 2 + Math.floor(load * 3.3 + rand());
        for (const pane of [0, side]) {
          for (let k = 0; k < clusters + (pane ? 1 : 0); k++) {
            const y = pane ? 0.055 + 0.174 * rand() : 0.089 + 0.232 * rand();
            const x = pane ? 0.398 + rand() * (0.493 - y * 0.55) : side < 0 ? -0.275 + rand() * 0.157 : 0.481 + rand() * (0.244 - 0.24 * y);
            const radius = (0.011 + 0.013 * rand()) * (0.73 + 0.53 * load) * (pane ? 0.9 : 1);
            const when = t + rand() * 0.165 + (pane ? 0 : 0.043);
            put(pane, when, x, y, radius, side);
            const fragments = 5 + Math.floor(6 * rand());
            for (let j = 0; j < fragments; j++) {
              const a = rand() * PI * 2, far = j >= 3;
              const radiusScale = far ? 0.075 + 0.248 * rand() : 0.26 + 0.44 * rand();
              const d = radius * (far ? 1.5 + 3.1 * rand() : 0.48 + 0.85 * rand());
              put(
                pane,
                when + rand() * (far ? 0.068 : 0.023),
                x + d * cos(a),
                y + 0.69 * d * sin(a),
                max(18e-4, radius * radiusScale),
                side
              );
            }
          }
        }
        if (!Number.isFinite(autoAt)) autoAt = Infinity;
      }
      function impact(st) {
        for (let i = 0; i < 2; i++) {
          const g = gates[i], v = i ? st.sprayR : st.sprayL;
          if (v < 0.068) g.ready = true;
          if (v > 0.153 && g.ready && st.t - g.last > 1.15) {
            g.last = st.t;
            g.time = st.t + 0.168;
            g.peak = v;
            g.ready = false;
          }
          if (g.time !== Infinity) {
            g.peak = max(g.peak, v);
            if (st.t >= g.time) {
              scatter(st.t, i ? 1 : -1, g.peak);
              g.time = Infinity;
            }
          }
        }
      }
      function hit(p, lo, hi) {
        for (let j = 0; j < 2; j++) {
          const a = threadAngle(p.x, p.y, blades[j]);
          if (a < 0 || a < lo || a > hi) continue;
          if (p.bead) {
            const b = blades[j], r = Math.hypot(p.x - b.pivotX, p.y - b.pivotY);
            const wet = min(45e-4, p.bead);
            rubber.pickup(j, r, wet);
            collected[j] += (wet / 25e-4) ** 3;
          }
          return true;
        }
        return false;
      }
      function run(p, t, dt, wind, forward, sideFlow, response) {
        const wet = smoothEdge(0.34, 0.97, 1 - p.ice);
        const slide = smoothEdge(72e-5, 39e-4, p.bead) * p.mobility * wet;
        const pin = 0.76 + 0.24 * sin(p.phase + 11 * t + 24 * p.x);
        const drift = sin(p.wander + 4.3 * t + p.x * 28) + 0.35 * sin(p.phase * 2 + 10 * t);
        const air = wind * slide * pin;
        const vx = p.pane ? -0.285 * air * forward : air * (0.08 * p.side - sideFlow + 0.021 * drift);
        const vy = p.pane ? -0.046 * slide + 0.023 * air + 0.018 * drift * slide : -0.04 * slide + (0.134 + 0.018 * drift) * air * forward;
        p.vx += (vx - p.vx) * response;
        p.vy += (vy - p.vy) * response;
        p.x += dt * p.vx;
        p.y += dt * p.vy;
        const dx = p.x - p.anchorX, dy = p.y - p.anchorY;
        if (dx * dx + dy * dy > 52e-4 ** 2) {
          const d = Math.hypot(dx, dy);
          if (lines.length < waterLineLimit) lines.push({
            x: p.x - 0.5 * dx,
            y: p.y - 0.5 * dy,
            pane: p.pane,
            r: max(68e-5, p.bead * (0.275 + 0.052 * drift)),
            len: 0.5 * d + 115e-5,
            ang: Math.atan2(dx, dy),
            start: t,
            life: 0.46 + 0.46 * p.spread,
            phase: p.phase
          });
          p.anchorX = p.x;
          p.anchorY = p.y;
          p.bead *= exp(-d * 0.93);
        }
      }
      function advance(st, dt, wiping, lo, hi) {
        const t = st.t;
        let n = 0;
        for (const l of lines) {
          if (t - l.start > l.life || !l.pane && wiping && hit(l, lo, hi)) continue;
          lines[n++] = l;
        }
        lines.length = n;
        n = 0;
        if (!patches.length) return;
        const u2 = st.u ?? st.speed, wind = min(2.5, (u2 / 21) ** 2), forward = Math.sign(u2);
        const sideFlow = 0.092 * sin(st.beta), response = 1 - exp(-dt * 12);
        for (const p of patches) {
          const age = t - p.start;
          if (age < 0) {
            patches[n++] = p;
            continue;
          }
          if (age > p.dryAt || !p.pane && wiping && hit(p, lo, hi)) continue;
          p.ice = p.pane ? 0 : 1 - smoothEdge(0.035, 0.5, age);
          if (p.ice < 0.67) run(p, t, dt, wind, forward, sideFlow, response);
          if (p.y < -0.01 || p.y > 0.542 || p.x < (p.pane ? -0.12 : -0.49) || p.x > 1.12) continue;
          patches[n++] = p;
        }
        patches.length = n;
      }
      reset();
      return {
        patches,
        lines,
        checkpoint,
        reset,
        impact,
        advance,
        get nextWipe() {
          return autoAt;
        },
        swept() {
          autoAt = Infinity;
        }
      };
    }
    const strokeTime = 1.46;
    const paneTilt = 0.718, paneZ = 0.016, bladeRest = -0.4, bladeCant = 0.401;
    const bladeAlong = 0.284;
    const blades = [
      { pivotX: -0.195, pivotY: -0.053, bladeCross: 0.069, length: 0.428, sweep: 1.782 },
      { pivotX: 0.331, pivotY: -0.029, bladeCross: 0.045, length: 0.478, sweep: 1.89 }
    ].map((spec) => {
      const halfBlade = spec.length / 2, rMin = Math.hypot(bladeAlong - halfBlade, spec.bladeCross), rMax = Math.hypot(bladeAlong + halfBlade, spec.bladeCross);
      return { ...spec, halfBlade, rMin, rMax };
    });
    const sweepAngle = blades.map((b) => b.sweep);
    const glassDropLimit = 2048, glassTrailLimit = 6144;
    let glassSolver = null;
    let wipersOn = false;
    let onWipeStroke = null;
    function setWipersEnabled(on) {
      wipersOn = !!on;
      const b = document.getElementById("wipe");
      if (b) b.setAttribute("aria-pressed", String(wipersOn));
    }
    function resetGlass() {
      setWipersEnabled(false);
      glassSolver?.reset();
    }
    function wipeNow(t) {
      return glassSolver?.wipe(t) ?? false;
    }
    function advanceGlass(st, dt) {
      if (dt > 0) glassSolver?.advance(st, dt);
    }
    function bladePhase(t) {
      const elapsed = t - (glassSolver?.start ?? -Infinity);
      return elapsed > 0 && elapsed < strokeTime ? sin(PI * elapsed / strokeTime) ** 1.5 : 0;
    }
    function threadAngle(x, y, b) {
      const dx = x - b.pivotX, dy = y - b.pivotY, r = sqrt(dx * dx + dy * dy);
      if (r < b.rMin || r > b.rMax) return -1;
      return (Math.atan2(dy, dx) - Math.asin(min(0.999, b.bladeCross / r)) - bladeCant - bladeRest) / b.sweep;
    }
    function liveGlass(rubber) {
      const drops = Array.from({ length: glassDropLimit }, () => ({})), trails = Array.from({ length: glassTrailLimit }, () => ({}));
      const grid = new Int32Array(180 * 63);
      const sweepWindow = blades.map(() => ({ nx: 0, ny: 0, halfSpan: 0 }));
      let seed, airCarry, sprayCarry, dirty, driving, grimeOutside = 0, grimeSwept = 0, grimePrev = 0, revision = 0;
      const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      const smooth = (x) => {
        x = sat(x);
        return x * x * (3 - 2 * x);
      };
      const state = {
        drops,
        trails,
        count: 0,
        threads: 0,
        start: -Infinity,
        previous: -Infinity,
        strokeIndex: 0,
        left: 0.18,
        right: 0.18,
        reset,
        wipe,
        advance,
        checkpoint,
        get grime() {
          return grimeSwept;
        },
        get grimeOutside() {
          return grimeOutside;
        },
        get grimeSwept() {
          return grimeSwept;
        },
        get grimePrev() {
          return grimePrev;
        },
        get revision() {
          return revision;
        }
      };
      const collected = [0, 0];
      const snow = state.snow = makeGlassSnow(rubber, collected);
      function checkpoint() {
        const { count, threads, start, previous, left, right, strokeIndex } = state;
        const saved = structuredClone({ seed, airCarry, sprayCarry, dirty, driving, grimeOutside, grimeSwept, grimePrev, collected, drops, trails });
        const restoreRubber = rubber.checkpoint(), restoreSnow = snow.checkpoint();
        return () => {
          ({ seed, airCarry, sprayCarry, dirty, driving, grimeOutside, grimeSwept, grimePrev } = saved);
          Object.assign(state, { count, threads, start, previous, left, right, strokeIndex });
          Object.assign(collected, saved.collected);
          for (let i = 0; i < drops.length; i++) drops[i] = { ...saved.drops[i] };
          for (let i = 0; i < trails.length; i++) trails[i] = { ...saved.trails[i] };
          restoreRubber();
          restoreSnow();
          revision++;
        };
      }
      function strike(t, x, y, r, snow2, age = 0) {
        if (state.count >= glassDropLimit) return;
        const p = drops[state.count++];
        p.start = t - age;
        p.x = x;
        p.y = y;
        p.lastX = x;
        p.lastY = y;
        p.r = r;
        p.snow = snow2;
        p.freeze = 0.15 + 0.54 * rand() + snow2 * 0.13;
        p.gain = 0.52 + rand() * 0.91;
        p.seed = rand();
        p.phase = rand() * 2 * PI;
        p.vx = p.vy = 0;
        p.bias = (rand() - 0.5) * 0.37;
        p.ice = snow2 * (1 - smooth((age - 0.035) / p.freeze));
        if (x > -0.235 && x < 0.59 && y < 0.466) dirty += r * r * 374;
      }
      function reset() {
        seed = 285193;
        airCarry = sprayCarry = driving = dirty = grimeOutside = grimeSwept = grimePrev = 0;
        state.strokeIndex = 0;
        state.start = state.previous = -Infinity;
        state.count = state.threads = 0;
        state.left = state.right = 0.18;
        collected[0] = collected[1] = 0;
        rubber.reset();
        snow.reset();
        for (let j = 0; j < 364; j++) strike(
          0,
          -0.474 + 1.585 * rand(),
          0.017 + rand() * 0.5,
          74e-5 + 333e-5 * rand() ** 3.25,
          0.25 + 0.71 * rand(),
          0.02 + 2.68 * rand()
        );
        revision++;
      }
      function wipe(t) {
        if (!Number.isFinite(t) || t < state.start + strokeTime) return false;
        if (Number.isFinite(state.start)) state.strokeIndex = (state.strokeIndex + 1) % 3;
        state.previous = state.start;
        state.start = t;
        rubber.begin(t - state.previous - strokeTime);
        snow.swept();
        dirty = driving = 0;
        grimePrev = grimeSwept;
        grimeSwept = max(0, grimePrev * 0.24 - 0.045);
        collected[0] = collected[1] = 0;
        revision++;
        return true;
      }
      function splash(t, left) {
        const u2 = rand() ** 1.41, x = left ? -0.436 + 0.462 * u2 : 0.971 - 0.495 * u2;
        const y = 0.012 + 0.466 * rand() ** 1.38, radius = 94e-5 + 432e-5 * rand() ** 2.5;
        strike(t, x, y, radius, 0.71 + 0.29 * rand());
        if (radius > 38e-4) for (let z = 0; z < 3; z++) {
          const a = rand() * 2 * PI, r = radius * (1.55 + 2.6 * rand());
          strike(t, x + r * cos(a), y + r * sin(a), 68e-5 + rand() * 12e-4, 0.91);
        }
      }
      function reversal(t) {
        for (let k = 0; k < 2; k++) {
          const { pivotX, pivotY, halfBlade, bladeCross } = blades[k];
          const a = sweepAngle[k] + bladeCant + bladeRest;
          const n = min(k ? 14 : 26, Math.round(collected[k] * 0.27));
          for (let j = 0; j < n; j++) {
            const along = bladeAlong + (2 * rand() - 1) * (halfBlade - 0.024), cross = bladeCross + 58e-4 + 22e-4 * rand();
            for (let h2 = 0; h2 < 3; h2++) {
              const f = along + 0.012 * (rand() - 0.5);
              strike(
                t,
                pivotX + f * cos(a) - cross * sin(a),
                pivotY + f * sin(a) + cross * cos(a),
                68e-5 + 183e-5 * rand() ** 2,
                0.12
              );
            }
          }
        }
      }
      function thread(p, t, distance) {
        if (state.threads >= glassTrailLimit) return;
        const q = trails[state.threads++];
        q.x = (p.x + p.lastX) * 0.5;
        q.y = (p.y + p.lastY) * 0.5;
        q.start = t;
        q.end = t + 0.54 + 0.65 * p.seed;
        q.s = p.seed;
        q.flow = 0.52 + 0.48 * sin(p.phase + 132 * q.y + 1.4 * sin(59 * q.x));
        q.r = max(68e-5, p.r * (0.122 + 0.127 * p.seed + 0.086 * q.flow));
        q.length = 0.5 * distance + 64e-5;
        q.a = Math.atan2(p.x - p.lastX, p.y - p.lastY);
        q.left = threadAngle(q.x, q.y, blades[0]);
        q.right = threadAngle(q.x, q.y, blades[1]);
      }
      function advance(st, dt) {
        const t = st.t, speed = max(0, st.speed), left = sat(st.sprayL), right = sat(st.sprayR);
        const v = min(1.48, speed / 21.5), pressure = v * v;
        const cross = -0.91 * sin(st.beta) + 0.026 * sin(4 * t);
        const air = (10 + 131 * v) * activeWeather.wetRate;
        airCarry += air * dt;
        while (airCarry >= 1) {
          airCarry--;
          strike(t, -0.474 + 1.585 * rand(), 0.017 + rand() * 0.5, 74e-5 + 333e-5 * rand() ** 3.25, 0.25 + 0.71 * rand());
        }
        const reachL = left * sqrt(left), reachR = right * sqrt(right), spray = reachL + reachR;
        snow.impact(st);
        sprayCarry += dt * 490 * min(1.32, spray) * (0.68 + 0.32 * activeWeather.wetRate);
        while (sprayCarry >= 1) {
          sprayCarry--;
          splash(t, rand() * spray < reachL);
        }
        const base = 0.18 + 0.104 * v;
        state.left = sat(state.left + dt * ((base - state.left) * 0.22 + left * (1 - state.left) * 2.65));
        state.right = sat(state.right + dt * ((base - state.right) * 0.22 + right * (1 - state.right) * 2.65));
        if (st.titleShot) {
          if (speed > 2.4) {
            driving += dt * (0.4 + 0.6 * v);
            if (t - state.start > 5.5 && dirty >= 0.7) wipe(t);
          }
        } else {
          const cycleNow = t - state.start;
          const midStroke = Number.isFinite(cycleNow) && cycleNow >= 0 && cycleNow < strokeTime;
          if (speed > 1.5) {
            const grimeRate = (0.015 + 0.024 * v + 0.052 * spray) * (0.65 + 0.55 * activeWeather.wetRate);
            grimeOutside = min(1, grimeOutside + dt * grimeRate * 1.15);
            grimeSwept = min(1, grimeSwept + dt * grimeRate);
          }
          if (!midStroke) grimePrev = grimeSwept;
          if (wipersOn && t - state.start >= strokeTime + 0.34) {
            if (wipe(t)) onWipeStroke?.();
          }
        }
        const cycle = t - state.start;
        const wiping = cycle >= 0 && cycle < strokeTime + dt;
        const a0 = wiping ? bladePhase(t - dt) : 0, a1 = wiping ? bladePhase(t) : 0;
        const reversing = wiping && cycle >= strokeTime * 0.5 && cycle - dt < strokeTime * 0.5;
        const lo = min(a0, a1), hi = reversing ? 1 : max(a0, a1);
        if (wiping) for (let k = 0; k < 2; k++) {
          const w2 = sweepWindow[k], sweep = blades[k].sweep;
          const mid = (lo + hi) * 0.5 * sweep + bladeCant + bladeRest;
          w2.nx = -sin(mid);
          w2.ny = cos(mid);
          w2.halfSpan = (hi - lo) * 0.5 * sweep;
        }
        let n = 0;
        for (let i = 0; i < state.threads; i++) {
          const q = trails[i];
          if (q.end <= t || wiping && (q.left >= lo && q.left <= hi || q.right >= lo && q.right <= hi)) continue;
          if (i !== n) {
            trails[i] = trails[n];
            trails[n] = q;
          }
          n++;
        }
        state.threads = n;
        const ax = 1 - Math.pow(0.852, 80 * dt), ay = 1 - Math.pow(0.897, 80 * dt);
        grid.fill(-1);
        n = 0;
        for (let i = 0; i < state.count; i++) {
          const p = drops[i], age = t - p.start;
          if (age > 24) continue;
          p.ice = age - 0.035 >= p.freeze ? 0 : p.snow * (1 - smooth((age - 0.035) / p.freeze));
          const liquid = 1 - p.ice;
          if (p.r > 162e-5 || p.vy > 5e-5 || p.vy < -5e-5) {
            const mobile = smooth((p.r - 162e-5) / 252e-5);
            const force = mobile * pressure * p.gain * smooth((liquid - 0.36) / 0.64);
            const drag = 0.93 + 0.226 * sin(13 * t + p.phase) + 0.173 * sin(128 * p.y + 5 * p.phase);
            const pin = 0.65 * smooth((sin(p.phase + 7 * t + 38 * p.x) - 0.695) * 3.3);
            const up = max(0, 0.24 * force * drag * (1 - pin) - 0.012) - 0.025 * mobile * liquid * max(0, 1 - v * 2);
            const lateral = up * (0.61 * (p.x - 0.271) + cross + p.bias + 0.194 * sin(109 * p.y + p.phase) + 0.122 * sin(t * 18 + p.phase));
            p.vx += (lateral - p.vx) * ax;
            p.vy += (up - p.vy) * ay;
            p.x += dt * p.vx;
            p.y += dt * p.vy;
          }
          if (p.y > 0.556 || p.y < -0.02 || p.x < -0.51 || p.x > 1.174) continue;
          if (wiping) {
            let removed = false;
            for (let k = 0; k < 2; k++) {
              const { pivotX, pivotY, bladeCross, rMin, rMax, sweep } = blades[k];
              const dx = p.x - pivotX, dy = p.y - pivotY, r = sqrt(dx * dx + dy * dy);
              if (r < rMin - p.r || r > rMax + p.r) continue;
              const contact = 34e-4 / sqrt(max(25e-4, r * r - bladeCross * bladeCross));
              const w2 = sweepWindow[k];
              if (r * 0.999 >= bladeCross && abs(w2.nx * dx + w2.ny * dy - bladeCross) > r * (w2.halfSpan + contact) + 1e-10) continue;
              const a = Math.atan2(dy, dx) - Math.asin(min(0.999, bladeCross / r)) - bladeCant - bladeRest;
              if (a > lo * sweep - contact && a < hi * sweep + contact) {
                rubber.pickup(k, r, p.r);
                collected[k] += (p.r / 25e-4) ** 3;
                removed = true;
                break;
              }
            }
            if (removed) continue;
          }
          if (liquid > 0.87 && p.r > 14e-4) {
            const index = Math.floor((p.y + 0.043) * 100) * 180 + Math.floor((p.x + 0.54) * 100);
            let merged = false;
            for (let yy = -1; yy <= 1 && !merged; yy++) for (let xx = -1; xx <= 1; xx++) {
              const a = grid[index + xx + 180 * yy];
              if (a < 0) continue;
              const b = drops[a];
              if (abs(p.vy) + abs(b.vy) < 0.011) continue;
              const dx = b.x - p.x, dy = b.y - p.y;
              if (dx * dx + dy * dy > (b.r + p.r) ** 2 * 0.81) continue;
              const sum = p.r ** 3 + b.r ** 3, f = p.r ** 3 / sum;
              b.x += f * (p.x - b.x);
              b.y += f * (p.y - b.y);
              b.vx = mix(b.vx, p.vx, f);
              b.vy = mix(b.vy, p.vy, f);
              b.r = min(65e-4, Math.cbrt(sum));
              merged = true;
              break;
            }
            if (merged) continue;
            grid[index] = n;
          }
          if (abs(p.vy) > 0.013) {
            const dx = p.x - p.lastX, dy = p.y - p.lastY, d2 = dx * dx + dy * dy;
            if (d2 > 36e-4 * 36e-4) {
              const distance = sqrt(d2);
              thread(p, t, distance);
              p.lastX = p.x;
              p.lastY = p.y;
              p.r *= 1 - 0.56 * distance;
            }
          }
          if (i !== n) {
            drops[i] = drops[n];
            drops[n] = p;
          }
          n++;
        }
        state.count = n;
        snow.advance(st, dt, wiping, lo, hi);
        if (wiping) {
          rubber.advance(cycle);
          if (reversing) reversal(t);
        }
        revision++;
      }
      reset();
      return state;
    }
    const bladeBlurGLSL = `
uniform sampler2D sweepLeft,sweepRight;
uniform vec4 sweepBoxL,sweepBoxR;
uniform vec2 sweepExposure;
uniform mat4 sweepProjection;
vec4 integrateWiper(sampler2D layer,vec4 rect,vec2 pivot,float angle,vec2 uv,vec2 glass){
  // Padded current bounds only. Do not fetch any glass or body colour.
  if(rect.z<=0.||any(lessThan(uv,rect.xy-vec2(.029,.049)))||
     any(greaterThan(uv,rect.xy+rect.zw+vec2(.029,.049))))return vec4(0.);
  vec2 rel=glass-pivot;
  if(dot(rel,rel)>${(Math.max(...blades.map((b) => b.rMax)) + 0.036) ** 2})return vec4(0.);
  vec4 mid=sweepProjection*vec4(glass,${paneZ},1.);
  vec4 tangent=sweepProjection*vec4(-rel.y,rel.x,0.,0.);
  vec4 radial=sweepProjection*vec4(rel,0.,0.);
  // Use the original ray as the centre sample to avoid subpixel phase drift.
  // The actual sample coordinates are perspective-divided after rotation.
  vec4 sum=vec4(0.);
  for(int j=-5;j<=5;j++){
    float a=angle*(float(j)/11.);
    vec4 delta=sin(a)*tangent+(cos(a)-1.)*radial;
    vec2 sampleUV=uv+(.5*delta.xy-(uv-.5)*delta.w)/max(.001,mid.w+delta.w);
    vec2 q=(sampleUV-rect.xy)/rect.zw;
    // The target has a clear transparent margin. The out-of-bounds test
    // also covers a blade cropped by the side of the current view.
    if(all(greaterThanEqual(q,vec2(0.)))&&all(lessThanEqual(q,vec2(1.))))
      sum+=texture2D(layer,q);
  }
  return sum*(1./11.);
}
vec4 exposeWipers(vec4 cabinPixel,vec2 uv,vec2 glass){
  if(abs(sweepExposure.x)<.000001||peek>.5||cabinPixel.a>=.999)return cabinPixel;
  vec4 l=integrateWiper(sweepLeft,sweepBoxL,vec2(${blades[0].pivotX},${blades[0].pivotY}),sweepExposure.x,uv,glass);
  vec4 r=integrateWiper(sweepRight,sweepBoxR,vec2(${blades[1].pivotX},${blades[1].pivotY}),sweepExposure.y,uv,glass);
  // All three layers are premultiplied. The cabin always remains in front.
  return cabinPixel+(1.-cabinPixel.a)*(l+(1.-l.a)*r);
}
`;
    function makeBladeBlur(T2, renderer2, room2, cam2, cockpit2, uniforms) {
      const pivots = [], lights = [];
      room2.traverse((o) => {
        if (Number.isInteger(o.userData?.blurBlade)) pivots[o.userData.blurBlade] = o;
        if (o.isLight) lights.push(o);
      });
      const units = [29, 30], masks = [1 << 29, 1 << 30], both = masks[0] | masks[1];
      const layers = [[], []];
      const originalLights = lights.map((o) => [o.layers.mask, o.shadow?.camera.layers.mask]);
      const rects = [new T2.Vector4(), new T2.Vector4()];
      const travel = new T2.Vector2(), plane = new T2.Matrix4(), pv = new T2.Matrix4();
      const clip = new T2.Matrix4(), crop = new T2.Matrix4(), corner = new T2.Vector3(), clear = new T2.Color();
      const projection = new T2.Matrix4(), inverse = new T2.Matrix4();
      const targets = units.map(() => trackRT(new T2.WebGLRenderTarget(1, 1, {
        type: rtType,
        samples: Math.min(2, cockpit2.samples),
        depthBuffer: true,
        resolveDepthBuffer: !handheld,
        minFilter: T2.LinearFilter,
        magFilter: T2.LinearFilter
      })));
      Object.assign(uniforms, {
        sweepLeft: { value: targets[0].texture },
        sweepRight: { value: targets[1].texture },
        sweepBoxL: { value: rects[0] },
        sweepBoxR: { value: rects[1] },
        sweepExposure: { value: travel },
        sweepProjection: { value: plane }
      });
      if (pivots[0] && pivots[1]) for (let i = 0; i < 2; i++) {
        pivots[i].traverse((o) => {
          if (!o.isMesh) return;
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          layers[i].push([o, o.layers.mask]);
        });
      }
      function base() {
        renderer2.setRenderTarget(cockpit2);
        renderer2.render(room2, cam2);
      }
      function bounds(i) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [mesh] of layers[i]) {
          clip.multiplyMatrices(pv, mesh.matrixWorld);
          const b = mesh.geometry.boundingBox;
          for (let j = 0; j < 8; j++) {
            corner.set(j & 1 ? b.max.x : b.min.x, j & 2 ? b.max.y : b.min.y, j & 4 ? b.max.z : b.min.z);
            corner.applyMatrix4(clip);
            const x = corner.x * 0.5 + 0.5, y = corner.y * 0.5 + 0.5;
            x0 = Math.min(x, x0);
            x1 = Math.max(x, x1);
            y0 = Math.min(y, y0);
            y1 = Math.max(y, y1);
          }
        }
        const box = rects[i];
        if (x1 < -0.035 || x0 > 1.035 || y1 < -0.06 || y0 > 1.06) {
          box.set(0, 0, 0, 0);
          return false;
        }
        const W = cockpit2.width, H = cockpit2.sensorHeight || cockpit2.height;
        x0 = (Math.floor(Math.max(x0, -0.045) * W) - 4) / W;
        y0 = (Math.floor(Math.max(y0, -0.075) * H) - 4) / H;
        x1 = (Math.ceil(Math.min(x1, 1.045) * W) + 4) / W;
        y1 = (Math.ceil(Math.min(y1, 1.075) * H) + 4) / H;
        box.set(x0, y0, x1 - x0, y1 - y0);
        return true;
      }
      function drawLayer(i) {
        if (!bounds(i)) return;
        const rect = rects[i], rt = targets[i];
        const size = Math.max(256, Math.ceil((cockpit2.sensorHeight || cockpit2.height) * 0.563 / 16) * 16);
        const aa = Math.min(2, cockpit2.samples);
        if (rt.samples !== aa) {
          rt.dispose();
          rt.samples = aa;
        }
        rt.setSize(size, size);
        const sx = rect.z, sy = rect.w;
        crop.set(
          1 / sx,
          0,
          0,
          (1 - 2 * rect.x - sx) / sx,
          0,
          1 / sy,
          0,
          (1 - 2 * rect.y - sy) / sy,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1
        );
        cam2.projectionMatrix.multiplyMatrices(crop, projection);
        cam2.projectionMatrixInverse.copy(cam2.projectionMatrix).invert();
        cam2.layers.set(units[i]);
        renderer2.setRenderTarget(rt);
        renderer2.render(room2, cam2);
      }
      return function drawCockpit2(t, skip) {
        travel.set(0, 0);
        if (skip || !layers[0].length || !layers[1].length || bladePhase(t) < 1e-5) return base();
        const half = 48e-4;
        const step = bladePhase(t + half) - bladePhase(t - half);
        if (Math.abs(step * sweepAngle[0]) < 135e-5) return base();
        travel.set(step * sweepAngle[0], step * sweepAngle[1]);
        const oldMask = cam2.layers.mask, oldAuto = renderer2.shadowMap.autoUpdate;
        let oldNeeds = renderer2.shadowMap.needsUpdate;
        const oldClearAlpha = renderer2.getClearAlpha(), oldAutoClear = renderer2.autoClear;
        renderer2.getClearColor(clear);
        projection.copy(cam2.projectionMatrix);
        inverse.copy(cam2.projectionMatrixInverse);
        try {
          for (let i = 0; i < 2; i++) for (const [mesh] of layers[i]) mesh.layers.set(units[i]);
          for (const light of lights) {
            light.layers.mask |= both;
            if (light.shadow) light.shadow.camera.layers.mask |= both;
          }
          cam2.layers.mask = oldMask & ~both;
          base();
          oldNeeds = renderer2.shadowMap.needsUpdate;
          pv.multiplyMatrices(projection, cam2.matrixWorldInverse);
          plane.multiplyMatrices(pv, pivots[0].parent.matrixWorld);
          renderer2.shadowMap.autoUpdate = false;
          renderer2.shadowMap.needsUpdate = false;
          renderer2.autoClear = true;
          renderer2.setClearColor(0, 0);
          drawLayer(0);
          drawLayer(1);
        } finally {
          for (let i = 0; i < 2; i++) for (const [mesh, mask] of layers[i]) mesh.layers.mask = mask;
          for (let i = 0; i < lights.length; i++) {
            lights[i].layers.mask = originalLights[i][0];
            if (lights[i].shadow) lights[i].shadow.camera.layers.mask = originalLights[i][1];
          }
          cam2.layers.mask = oldMask;
          cam2.projectionMatrix.copy(projection);
          cam2.projectionMatrixInverse.copy(inverse);
          renderer2.shadowMap.autoUpdate = oldAuto;
          renderer2.shadowMap.needsUpdate = oldNeeds;
          renderer2.autoClear = oldAutoClear;
          renderer2.setClearColor(clear, oldClearAlpha);
          renderer2.setRenderTarget(cockpit2);
        }
      };
    }
    const bladeWaterSize = 256;
    function makeBladeWater(T2) {
      const N = bladeWaterSize, dt = strokeTime / (N - 1);
      const pixels = new Uint8Array(N * N * 4);
      const texture = new T2.DataTexture(pixels, N, N, T2.RGBAFormat, T2.UnsignedByteType);
      texture.name = "Rubber moisture by radius and contact time";
      texture.minFilter = texture.magFilter = T2.LinearFilter;
      texture.wrapS = texture.wrapT = T2.ClampToEdgeWrapping;
      texture.generateMipmaps = false;
      const strips = blades.map(({ rMin, rMax }) => {
        const dr = (rMax - rMin) / (N - 1);
        return {
          dr,
          diffusion: min(0.18, dt * 58e-7 / (dr * dr)),
          stored: new Float32Array(N),
          next: new Float32Array(N),
          transfer: new Float32Array(N),
          hits: new Float32Array(N)
        };
      });
      const response = 1 - exp(-dt / 0.02);
      let row, pair, from, to;
      function reset() {
        pixels.fill(0);
        row = -1;
        pair = 1;
        from = 0;
        to = N - 1;
        for (const s of strips) {
          s.stored.fill(0);
          s.hits.fill(0);
          s.transfer.fill(0);
        }
      }
      function begin(rest) {
        pair = 1 - pair;
        row = -1;
        const remaining = exp(-max(0, rest) / 1.8);
        for (const s of strips) {
          s.hits.fill(0);
          for (let i = 0; i < N; i++) s.transfer[i] = s.stored[i] *= remaining;
        }
        advance(0);
      }
      function pickup(k, r, radius) {
        const { dr, hits } = strips[k];
        const centre = (r - blades[k].rMin) / dr, sigma = (165e-5 + 0.74 * radius) / dr;
        const lo = max(0, Math.floor(centre - 3.5 * sigma)), hi = min(N - 1, Math.ceil(centre + 3.5 * sigma));
        const volume = (radius / 25e-4) ** 3 / (sqrt(2 * PI) * sigma);
        for (let i = lo; i <= hi; i++) {
          const d = (i - centre) / sigma;
          hits[i] += volume * exp(-0.5 * d * d);
        }
      }
      function advance(cycle) {
        const last = min(N - 1, Math.ceil(cycle / dt));
        for (let j = row + 1; j <= last; j++) {
          const delta = j ? abs(sin(PI * j / (N - 1)) ** 1.5 - sin(PI * (j - 1) / (N - 1)) ** 1.5) : 0;
          for (let k = 0; k < 2; k++) {
            const s = strips[k], { stored, next, hits, transfer, dr, diffusion } = s;
            const { rMin, sweep } = blades[k], angle = delta * sweep;
            let keep = j ? exp(-dt * 0.87 - angle * rMin * 2.68) : 1;
            const falloff = exp(-angle * dr * 2.68);
            for (let i = 0; i < N; i++) {
              const v = stored[i], left = i ? stored[i - 1] : v, right = i + 1 < N ? stored[i + 1] : v;
              const spread = v + diffusion * (left + right - 2 * v);
              const flow = min(0.12, angle * 8e-3 * (rMin + i * dr) / dr);
              const load = (spread + flow * (left - v)) * keep;
              transfer[i] += (load - transfer[i]) * response;
              next[i] = load + (j === last ? hits[i] : 0);
              pixels[(j * N + i) * 4 + 2 * pair + k] = Math.round(255 * (1 - exp(-2.35 * transfer[i])));
              keep *= falloff;
            }
            s.stored = next;
            s.next = stored;
            if (j === last) hits.fill(0);
          }
        }
        if (last > row) {
          from = min(from, row + 1);
          to = max(to, last);
          row = last;
        }
      }
      function upload() {
        if (to < from) return;
        texture.clearUpdateRanges();
        if (to - from < 16) for (let y = from; y <= to; y++) texture.addUpdateRange(y * N * 4, N * 4);
        texture.needsUpdate = true;
        from = N;
        to = -1;
      }
      function checkpoint() {
        const saved = structuredClone({ row, pair, pixels, strips });
        return () => {
          row = saved.row;
          pair = saved.pair;
          pixels.set(saved.pixels);
          for (let k = 0; k < strips.length; k++) {
            for (const key of ["stored", "next", "transfer", "hits"]) strips[k][key].set(saved.strips[k][key]);
          }
          from = 0;
          to = N - 1;
          texture.clearUpdateRanges();
          texture.needsUpdate = true;
        };
      }
      return { texture, reset, begin, pickup, advance, upload, checkpoint, get pair() {
        return pair;
      } };
    }
    const bladeMoistGLSL = `
uniform sampler2D bladeWater;
uniform vec3 wipeState;
float rubberWet(float side,float radius,float contact,float cycle,vec2 span) {
  if(cycle<0.)return .25;
  float pair=wipeState.z;
  if(contact>cycle) {
    contact=max(contact,${strokeTime}-contact);
    pair=1.-pair;
  }
  vec2 q=vec2((radius-span.x)/(span.y-span.x),contact/${strokeTime});
  vec2 uv=(.5+clamp(q,0.,1.)*${bladeWaterSize - 1}.)/${bladeWaterSize}.;
  vec4 loads=texture2D(bladeWater,uv);
  vec2 wet=mix(loads.rg,loads.ba,pair);
  return .25+.95*mix(wet.x,wet.y,step(.5,side));
}
`;
    function makeSlushFilm(snow) {
      let slushScale = detail.glassScale;
      const atlasW = () => Math.max(256, Math.round(2304 * slushScale / 16) * 16);
      const atlasH = () => Math.max(160, Math.round(1376 * slushScale / 16) * 16);
      const atlas = trackRT(new T.WebGLRenderTarget(atlasW(), atlasH(), { depthBuffer: false, stencilBuffer: false }));
      u.slushSize = { value: new T.Vector2(atlas.width, atlas.height) };
      atlas.texture.name = "Glass \u2022 slush, melting beads and slipstream rivulets";
      u.slushMap = { value: atlas.texture };
      u.slushOn = { value: 0 };
      const tint = u.slushTint = { value: V() };
      const room2 = new T.Scene(), geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1));
      const N = (slushLimit + waterLineLimit) * 4;
      const coords = new Float32Array(N), form = new Float32Array(N), detail2 = new Float32Array(N);
      const attribs = [coords, form, detail2].map((v, i) => {
        const a = new T.InstancedBufferAttribute(v, 4);
        a.setUsage(T.DynamicDrawUsage);
        geo.setAttribute(["slushPatch", "pose", "liquid"][i], a);
        return a;
      });
      const material = new T.ShaderMaterial({
        uniforms: { slushRes: u.slushSize },
        depthWrite: false,
        depthTest: false,
        transparent: true,
        blending: T.CustomBlending,
        blendEquation: T.MaxEquation,
        blendSrc: T.OneFactor,
        blendDst: T.OneFactor,
        vertexShader: `
    attribute vec4 slushPatch,pose,liquid;
    varying vec2 rel;
    varying vec4 shape,water;
    void main(){
      shape=pose;water=liquid;
      rel=position.xy*2.*slushPatch.zw;
      vec2 m=slushPatch.xy+rel;
      vec2 px=pose.x==0.?(m+vec2(.5,.041))*(2304./1.656):
         vec2(pose.x<0.?0.:1152.,864.)+960.*(m+vec2(.12,.06));
      gl_Position=vec4(2.*px/vec2(2304.,1376.)-1.,0.,1.);
    }`,
        fragmentShader: `
    uniform vec2 slushRes;
    varying vec2 rel;
    varying vec4 shape,water;
    float hash(vec2 p){
      vec3 u=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
      u+=dot(u,u.yzx+33.33);return fract((u.x+u.y)*u.z);
    }
    float grain(vec2 p){
      vec2 a=floor(p),b=fract(p);b=b*b*(3.-2.*b);
      return mix(mix(hash(a),hash(a+vec2(1.,0.)),b.x),
                 mix(hash(a+vec2(0.,1.)),hash(a+vec2(1.)),b.x),b.y);
    }
    vec2 local(vec2 v,float angle){
       float c=cos(angle),s=sin(angle);return vec2(c*v.x-s*v.y,s*v.x+c*v.y);
    }
    void main(){
      float pane=shape.x;
      vec2 normPx=gl_FragCoord.xy/slushRes;
      if(pane==0.?normPx.y>=(864./1376.):(normPx.y<(864./1376.)||(normPx.x-0.5)*pane<0.))discard;
      float ice=shape.y,seed=shape.z,fade=shape.w;
      vec2 w=local(rel,water.z)/water.xy;
      if(ice<0.){
        float h=fade*max(0.,1.-w.x*w.x)*(1.-smoothstep(.59,1.,abs(w.y)));
        gl_FragColor=vec4(.22*h,.24*h,0.,h);return;
      }
      // A rough clump recedes to an elongated lens. Grain positions stay
      // fixed in metres while ice thins, rather than swimming as it melts.
      float mass=0.;
      if(ice>.001){
        vec2 p=local(rel,seed)/water.w;
        p.y*=1.+.33*sin(4.21*seed);
        vec2 g=rel*155.+seed*21.;
        float coarse=grain(g),fine=grain(3.43*g+3.),crystal=grain(9.27*g+7.);
        float d=length(p)+.49*(coarse-.5)+.28*(fine-.5)+.21*(crystal-.5);
        float fill=1.-smoothstep(.54*ice+.15,.68*ice+.47,d);
        mass=fill*(.39+.32*fine+.23*crystal+.18*coarse)*smoothstep(.0,.56,ice);
      }
      w.x*=1.+.24*w.y;
      float rho=dot(w,w)+.046*sin(4.*w.x+seed)*cos(6.*w.y-seed);
      float wet=(1.-smoothstep(.60,1.,rho))*(1.-.16*ice);
      float bulge=wet*sqrt(max(0.,1.-rho))*min(.97,water.x*233.);
      gl_FragColor=vec4(max(.32*mass,bulge),wet,mass,0.)*fade;
    }`
      });
      const mesh = new T.Mesh(geo, material);
      mesh.frustumCulled = false;
      room2.add(mesh);
      return function paintSlush(t) {
        let n = 0;
        for (const p of snow.patches) {
          const age = t - p.start;
          if (age <= 0) continue;
          const v = Math.hypot(p.vx, p.vy), stretch = 1 + min(2.9, 10.5 * v);
          const r = 0.33 * p.r * (1 + 0.22 * exp(-age * 18) * sin(46 * age));
          const hit = 1 + (0.41 + 0.19 * p.mobility) * exp(-age * 18);
          const rx = max(95e-5, p.bead / sqrt(stretch)) * hit, ry = p.bead * stretch * hit;
          const span = max(rx * 1.35, ry * 1.18, r * (p.ice > 1e-3 ? 2.45 : 0.01));
          coords[n] = p.x;
          coords[n + 1] = p.y;
          coords[n + 2] = coords[n + 3] = span;
          form[n] = p.pane;
          form[n + 1] = p.ice;
          form[n + 2] = p.phase;
          form[n + 3] = sat(120 * age) * sat((p.dryAt - age) * 1.3);
          detail2[n] = rx;
          detail2[n + 1] = ry;
          detail2[n + 2] = Math.atan2(-p.vx, -p.vy);
          detail2[n + 3] = r;
          n += 4;
        }
        for (const l of snow.lines) {
          const age = t - l.start;
          if (age < 0) continue;
          const span = l.len + l.r;
          coords[n] = l.x;
          coords[n + 1] = l.y;
          coords[n + 2] = coords[n + 3] = span;
          form[n] = l.pane;
          form[n + 1] = -1;
          form[n + 2] = l.phase;
          form[n + 3] = 0.92 * (1 - age / l.life) ** 2;
          detail2[n] = l.r;
          detail2[n + 1] = l.len;
          detail2[n + 2] = l.ang;
          detail2[n + 3] = 0;
          n += 4;
        }
        u.slushOn.value = +!!n;
        if (!n) return;
        const colour = tint.value.set(7e-3, 9e-3, 0.012);
        for (const lp of lightUniforms.lamps.value) {
          const d = wc.position.distanceTo(lp);
          const f = 5.6 * (1 - smoothEdge(21, 40, d)) / (d * d + 7);
          if (lp.w >= 3) {
            const rgb = lanternColors[lp.w - 3];
            colour.x += f * rgb.r;
            colour.y += f * rgb.g;
            colour.z += f * rgb.b;
            continue;
          }
          colour.x += f;
          colour.y += f * (lp.w === 2 ? roseLampColor.g : lp.w ? 0.57 : 1.04);
          colour.z += f * (lp.w === 2 ? roseLampColor.b : lp.w ? 0.28 : 1.12);
        }
        geo.instanceCount = n / 4;
        for (const a of attribs) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, n);
          a.needsUpdate = true;
        }
        if (slushScale !== detail.glassScale) {
          slushScale = detail.glassScale;
          atlas.setSize(atlasW(), atlasH());
          u.slushSize.value.set(atlas.width, atlas.height);
        }
        renderer.setRenderTarget(atlas);
        renderer.render(room2, eyeQuad);
      };
    }
    function buildGlassFilm() {
      const rubber = makeBladeWater(T);
      const live = glassSolver = liveGlass(rubber);
      const paintSlush = makeSlushFilm(live.snow);
      const { drops, trails } = live;
      u.bladeWater = { value: rubber.texture };
      u.wipeState = { value: new T.Vector3(-1, 2.41, 1) };
      u.sideWet = { value: new T.Vector2(0.18, 0.18) };
      let filmScale = detail.glassScale;
      const fieldW = () => Math.max(256, Math.round(2304 * filmScale / 16) * 16);
      const fieldH = () => Math.max(96, Math.round(864 * filmScale / 16) * 16);
      const field = trackRT(new T.WebGLRenderTarget(fieldW(), fieldH(), { depthBuffer: false, stencilBuffer: false }));
      field.texture.name = "Windscreen \u2022 height, liquid, ice, trail";
      u.filmSize = { value: new T.Vector2(field.width, field.height) };
      const room2 = new T.Scene(), g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1));
      const MAX = glassDropLimit + glassTrailLimit, A = new Float32Array(4 * MAX), B = new Float32Array(4 * MAX);
      const attr = new T.InstancedBufferAttribute(A, 4), detail2 = new T.InstancedBufferAttribute(B, 4);
      attr.setUsage(T.DynamicDrawUsage);
      detail2.setUsage(T.DynamicDrawUsage);
      g.setAttribute("dropPatch", attr);
      g.setAttribute("shape", detail2);
      const filmMat = new T.ShaderMaterial({
        depthWrite: false,
        depthTest: false,
        transparent: true,
        blending: T.CustomBlending,
        blendEquation: T.MaxEquation,
        blendSrc: T.OneFactor,
        blendDst: T.OneFactor,
        vertexShader: `
    attribute vec4 dropPatch,shape;
    varying vec2 coord;
    varying vec4 meta;
    varying float size;
    void main(){
      coord=position.xy*2.;meta=shape;size=dropPatch.z;
      float c=cos(shape.x),s=sin(shape.x);
      vec2 q=dropPatch.xy+mat2(c,-s,s,c)*(coord*dropPatch.zw);
      gl_Position=vec4((q+vec2(.5,.041))*vec2(2./1.656,2./.621)-1.,0.,1.);
    }`,
        fragmentShader: `
    varying vec2 coord;varying vec4 meta;varying float size;
    void main(){
      vec2 p=coord;float seed=meta.w;
      if(meta.z<0.){
        float crossSection=max(0.,1.-p.x*p.x);
        float thread=crossSection*(1.-smoothstep(.62,1.,abs(p.y)))*meta.y;
        gl_FragColor=vec4(.134*thread,0.,0.,thread);
        return;
      }
      float ice=meta.z;
      float edge=sin(seed+4.7*p.x+2.3*p.y)*sin(seed+5.7*p.y-2.9*p.x);
      p.x*=1.-.155*p.y;
      float grit=sin(13.*p.x+seed)*cos(p.y*10.+seed);
      float rim=dot(p,p)+(.062+.243*ice)*edge+.141*ice*grit;
      float dome=max(0.,1.-rim);
      float cover=meta.y*(1.-smoothstep(.69,1.,rim));
      gl_FragColor=vec4(sqrt(dome)*cover*min(.94,185.*size),
                      cover*(1.-.62*ice),cover*ice*(.82+.18*grit),0.);
    }`
      });
      const mesh = new T.Mesh(g, filmMat);
      mesh.frustumCulled = false;
      room2.add(mesh);
      u.film = { value: field.texture };
      let prior = -1, revision = -1;
      return function flushFilm2(t) {
        if (t === prior && revision === live.revision) return;
        prior = t;
        revision = live.revision;
        const cycle = Number.isFinite(live.start) ? min(60, t - live.start) : -1;
        const age = Number.isFinite(live.previous) ? t - live.previous - strokeTime : t + 2.41;
        u.wipeState.value.set(cycle, min(60, age), rubber.pair);
        u.sideWet.value.set(live.left, live.right);
        rubber.upload();
        paintSlush(t);
        let m = 0;
        for (let i = 0; i < live.count; i++) {
          const p = drops[i], age2 = t - p.start, vy = abs(p.vy);
          const hit = exp(-age2 * 24.4), r = p.r * (1 + 0.395 * p.ice + 0.36 * hit);
          const squash = 1 + min(0.51, 1.56 * vy) + 0.07 * sin(8 * t + p.phase) * min(1, vy * 12);
          A[m] = p.x;
          A[m + 1] = p.y;
          A[m + 2] = r / sqrt(squash);
          A[m + 3] = r * squash * (0.87 + 0.28 * p.seed);
          B[m] = Math.atan2(p.vx, 0.035 + vy) + 0.12 * sin(p.phase);
          B[m + 1] = sat(age2 * 70.4) * sat((24 - age2) * 0.8);
          B[m + 2] = p.ice;
          B[m + 3] = p.phase;
          m += 4;
        }
        for (let i = 0; i < live.threads; i++) {
          const p = trails[i];
          const age2 = t - p.start;
          A[m] = p.x;
          A[m + 1] = p.y;
          A[m + 2] = p.r;
          A[m + 3] = p.length;
          B[m] = p.a;
          B[m + 1] = (0.7 + 0.27 * p.s) * exp(-age2 * (2.5 + 2.6 * (1 - p.flow))) * (0.69 + 0.37 * p.flow) * sat((p.end - t) * 42);
          B[m + 2] = -1;
          B[m + 3] = p.s;
          m += 4;
        }
        g.instanceCount = m / 4;
        if (m) for (let a of [attr, detail2]) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, m);
          a.needsUpdate = true;
        }
        if (filmScale !== detail.glassScale) {
          filmScale = detail.glassScale;
          field.setSize(fieldW(), fieldH());
          u.filmSize.value.set(field.width, field.height);
        }
        renderer.setRenderTarget(field);
        renderer.render(room2, eyeQuad);
      };
    }
    const wetGlass = `
uniform sampler2D film;
${bladeMoistGLSL}
vec4 bladeFilm(vec2 p,float sweep,float side,float cycle,float ageBase,vec3 rubber){
 float radius=length(p);
 float radialMask=smoothstep(rubber.x-.001,rubber.x+.001,radius)*
                  (1.-smoothstep(rubber.y-.0012,rubber.y+.0012,radius));
 float start=asin(clamp(rubber.z/max(.001,radius),-.95,.95))+${bladeCant + bladeRest};
 float a=atan(p.y,p.x)-start;
 float along=smoothstep(-.004,.003,radius*a)*(1.-smoothstep(-.003,.004,radius*(a-sweep)));
 float mask=radialMask*along;
 float outward=asin(pow(clamp(a/sweep,0.,1.),.6666667))*(${strokeTime}/3.14159265);
 float back=${strokeTime}-outward;
 float age=cycle>=back?cycle-back:(cycle>=outward?cycle-outward:ageBase+outward);
 // Controlled by time since contact at this particular point on the glass.
 float load=rubberWet(side,radius,cycle>=back?back:outward,cycle,rubber.xy);
 float fresh=mask*exp(-age*2.87);
 float older=mask*exp(-age*.39);
 float noise=valueNoise(vec2(a*3.5+side*13.,radius*156.));
 float r=radius+.00036*(noise-.5);
 float lines=.25+.75*valueNoise(vec2(r*625.,side*7.9));
 float groove=exp(-abs(r-(.285+side*.061))*970.)+.65*exp(-abs(r-(.382+side*.024))*1450.)
          +.55*exp(-abs(r-(.421-side*.104))*1030.);
 float edge=exp(-abs(radius-rubber.y)*369.)*along;
 float band=fresh*(.65*lines+noise*.65)+(.06*mask+older*.35)*(groove+.17*lines)+.12*edge;
 float sheen=mask*groove*(.035+.386*older)+.205*edge*(.21+older);
 float blade=sweep*pow(max(0.,sin(3.14159265*clamp(cycle/${strokeTime},0.,1.))),1.5);
 float ridge=radialMask*exp(-abs((a-blade)*radius)*188.)*smoothstep(.0,.13,blade);
 return vec4(band*load,sheen*(.18+.82*load),ridge*load,mask);
}
vec4 wipeMarks(vec2 p){
 float cycle=wipeState.x,age=wipeState.y;
 vec4 l=bladeFilm(p-vec2(${blades[0].pivotX},${blades[0].pivotY}),${sweepAngle[0]},0.,cycle,age,vec3(${blades[0].rMin},${blades[0].rMax},${blades[0].bladeCross}));
 vec4 r=bladeFilm(p-vec2(${blades[1].pivotX},${blades[1].pivotY}),${sweepAngle[1]},1.,cycle,age,vec3(${blades[1].rMin},${blades[1].rMax},${blades[1].bladeCross}));
 return max(l,r);
}
vec4 bladeSweepGrime(vec2 p,float sweep,float cycle,vec3 rubber){
 float radius=length(p);
 float radialMask=smoothstep(rubber.x-.003,rubber.x+.004,radius)*
                  (1.-smoothstep(rubber.y-.004,rubber.y+.003,radius));
 float start=asin(clamp(rubber.z/max(.001,radius),-.95,.95))+${bladeCant + bladeRest};
 float a=atan(p.y,p.x)-start;
 float along=smoothstep(-.005,.004,radius*a)*(1.-smoothstep(-.004,.005,radius*(a-sweep)));
 float fanMask=radialMask*along;
 float outward=asin(pow(clamp(a/sweep,0.,1.),.6666667))*(${strokeTime}/3.14159265);
 float back=${strokeTime}-outward;
 float passOut=smoothstep(outward-.032,outward+.018,cycle);
 float passBack=smoothstep(back-.032,back+.018,cycle);
 float progress=cycle<0.?1.:clamp(passOut*.72+passBack*.28,0.,1.);
 float blade=sweep*pow(max(0.,sin(3.14159265*clamp(cycle/${strokeTime},0.,1.))),1.5);
 float dirSign=cycle<${strokeTime * 0.5}?1.:-1.;
 float ahead=(a-blade)*radius*dirSign;
 float bowWave=radialMask*exp(-max(0.,ahead)*145.)*smoothstep(-.008,.003,ahead)
               *smoothstep(.0,.09,blade)*smoothstep(${strokeTime + 0.02},${strokeTime - 0.12},cycle)*step(0.,cycle);
 float outerRim=exp(-abs(radius-rubber.y-.008)*105.)*smoothstep(-.02,.01,radius*a)*(1.-smoothstep(-.01,.02,radius*(a-sweep)));
 float sideRim=radialMask*(exp(-abs(a*radius+.004)*95.)+exp(-abs((a-sweep)*radius-.006)*95.));
 float arcRim=clamp(outerRim+sideRim*.65,0.,1.);
 return vec4(fanMask,progress,bowWave,arcRim);
}
vec4 wipeGrimeInfo(vec2 p){
 float cycle=wipeState.x;
 vec4 l=bladeSweepGrime(p-vec2(${blades[0].pivotX},${blades[0].pivotY}),${sweepAngle[0]},cycle,vec3(${blades[0].rMin},${blades[0].rMax},${blades[0].bladeCross}));
 vec4 r=bladeSweepGrime(p-vec2(${blades[1].pivotX},${blades[1].pivotY}),${sweepAngle[1]},cycle,vec3(${blades[1].rMin},${blades[1].rMax},${blades[1].bladeCross}));
 float fanMask=max(l.x,r.x);
 float progress=max(l.y*l.x,r.y*r.x);
 float bowWave=max(l.z,r.z);
 float arcRim=max(l.w*(1.-r.x*.9),r.w*(1.-l.x*.9));
 return vec4(fanMask,progress,bowWave,arcRim);
}
`;
    const cockpitMassCentre = V(0.326, 0.5, -0.31);
    function treePendulum(T2, anchor) {
      const L = 0.049, offset = 0.042, I = 755e-6;
      const gravity = V(0, -9.81, 0), down = V(0, -1, 0), up = V(0, 1, 0);
      const d = V(), r = V(), v = V(), spin = V(), n = V(), hdot = V(), angular = V();
      const mount = anchor.clone().sub(cockpitMassCentre);
      const arm = V(), oldArm = V(), slope = V(), oldSlope = V(), armAcc = V(), acc = V(), filtered = V();
      const effective = V(), link = V(), card = V(), lateral = V();
      const tilt2 = new T2.Quaternion(), heading = new T2.Quaternion(), inv = new T2.Quaternion();
      const bodyQ = new T2.Quaternion(), twist = new T2.Quaternion(), euler = new T2.Euler();
      let phi, omega, warm;
      function reset() {
        d.copy(down);
        r.copy(down).multiplyScalar(L + offset);
        v.set(0, 0, 0);
        spin.set(0, 0, 0);
        filtered.set(0, 0, 0);
        oldSlope.set(0, 0, 0);
        warm = 0;
        phi = -0.27;
        omega = 0;
        link.copy(down);
        bodyQ.setFromAxisAngle(up, phi);
      }
      function step(st, dt) {
        if (!(dt > 0)) return;
        const rate = st.yawRate, alpha = st.yawAcc;
        tilt2.setFromEuler(euler.set(st.roadPitch + st.bodyPitch, 0, st.roadRoll + st.bodyRoll, "YXZ"));
        heading.setFromAxisAngle(up, -st.body);
        inv.multiplyQuaternions(heading, tilt2).invert();
        arm.copy(mount).applyQuaternion(tilt2);
        if (warm === 0) oldArm.copy(arm);
        slope.subVectors(arm, oldArm).multiplyScalar(1 / dt);
        if (warm < 2) oldSlope.copy(slope);
        armAcc.subVectors(slope, oldSlope).multiplyScalar(1 / dt);
        oldArm.copy(arm);
        oldSlope.copy(slope);
        warm = Math.min(2, warm + 1);
        acc.set(
          st.ax - alpha * arm.z - rate * rate * arm.x - 2 * rate * slope.z,
          0,
          -st.az + alpha * arm.x - rate * rate * arm.z + 2 * rate * slope.x
        ).add(armAcc);
        acc.clampLength(0, 15).applyQuaternion(heading);
        filtered.lerp(acc, 1 - Math.exp(-dt / 0.023));
        const parts = Math.max(1, Math.ceil(dt * 240)), h2 = dt / parts;
        for (let j = 0; j < parts; j++) {
          n.copy(r).addScaledVector(d, -offset).normalize();
          const drag = 2.62 + 1.42 * v.length() + 32 * Math.max(0, 0.64 + n.y);
          effective.copy(gravity).sub(filtered).addScaledVector(v, -drag);
          hdot.copy(v).addScaledVector(spin, -offset);
          angular.copy(d).multiplyScalar(-spin.lengthSq()).addScaledVector(spin, -5.7);
          const proj = d.dot(n);
          const tension = Math.max(0, (n.dot(effective) - offset * n.dot(angular) + hdot.lengthSq() / L) / (1 + offset * offset / I * (1 - proj * proj)));
          angular.addScaledVector(n, tension * offset / I).addScaledVector(d, -tension * offset * proj / I);
          spin.addScaledVector(angular, h2);
          v.addScaledVector(effective, h2).addScaledVector(n, -tension * h2);
          d.addScaledVector(spin, h2).normalize();
          spin.addScaledVector(d, -spin.dot(d));
          r.addScaledVector(v, h2);
          n.copy(r).addScaledVector(d, -offset).normalize();
          r.copy(n).multiplyScalar(L).addScaledVector(d, offset);
          v.addScaledVector(n, offset * n.dot(spin) - v.dot(n));
          link.copy(n).applyQuaternion(inv);
          lateral.copy(v).applyQuaternion(inv);
          const yawImpulse = 18 * Math.tanh(alpha / 18);
          omega += (yawImpulse * 0.96 + 5.4 * lateral.x + 12.3 * link.x - 13.5 * (phi + 0.27) - 2.36 * omega) * h2;
          phi += omega * h2;
        }
        card.copy(d).applyQuaternion(inv);
        bodyQ.setFromUnitVectors(down, card).multiply(twist.setFromAxisAngle(up, phi));
      }
      function checkpoint() {
        const live = [d, r, v, spin, filtered, oldArm, oldSlope, link, bodyQ];
        const poses = live.map((p) => p.clone()), saved = { phi, omega, warm };
        return () => {
          ({ phi, omega, warm } = saved);
          live.forEach((p, i) => p.copy(poses[i]));
        };
      }
      reset();
      return { L, link, bodyQ, step, reset, checkpoint };
    }
    function hangFir(T2, mirror, finish) {
      const mount = group(mirror, 0, -0.046, 1e-3);
      const tree = group(mount);
      tree.name = "Cedar paper \u2022 die-cut pendant";
      const anchor = mount.getWorldPosition(V());
      const sim = treePendulum(T2, anchor);
      const upright = V(0, 1, 0), link = V();
      const cordMat = new T2.MeshStandardMaterial({ color: 10128236, roughness: 0.844 });
      const blackLoop = new T2.MeshStandardMaterial({ color: 2696737, roughness: 0.88 });
      const loop = piece(mount, new T2.TorusGeometry(41e-4, 91e-5, 7, 24), blackLoop, 0, 1e-3, 0);
      loop.rotation.y = 0.11;
      const cords = [-1, 1].map((s) => piece(mount, new T2.CylinderGeometry(56e-5, 55e-5, 1, 7), cordMat));
      const edge = [
        [0, 5],
        [2.5, 4.4],
        [4.2, 1.9],
        [5, -1.7],
        [9.3, -8.4],
        [12.4, -12.1],
        [12, -13.1],
        [6.35, -12.5],
        [10.6, -18.3],
        [18, -24.3],
        [17.7, -25.5],
        [10.7, -25.1],
        [15.2, -31.2],
        [23.6, -37.4],
        [23.2, -38.7],
        [15.4, -38.2],
        [19, -43.1],
        [28.6, -51.1],
        [28.2, -52.7],
        [19.9, -51.7],
        [23.7, -57.3],
        [32.1, -64.35],
        [31.8, -66.1],
        [18, -65.3],
        [5.3, -65.5],
        [5.5, -70.5],
        [10.8, -71.55],
        [11.3, -75.5],
        [10.3, -76.3]
      ];
      const pts = edge.concat(edge.slice(1).reverse().map(([x, y]) => [-x, y]));
      const shape = new T2.Shape();
      const at = ([x, y]) => new T2.Vector2(1e-3 * x, 1e-3 * y);
      for (let i = 0; i < pts.length; i++) {
        const p = at(pts[i]), b = p.clone().lerp(at(pts[(i + pts.length - 1) % pts.length]), 0.108), a = p.clone().lerp(at(pts[(i + 1) % pts.length]), 0.108);
        if (i === 0) shape.moveTo(b.x, b.y);
        else shape.lineTo(b.x, b.y);
        shape.quadraticCurveTo(p.x, p.y, a.x, a.y);
      }
      shape.closePath();
      const hole = new T2.Path();
      hole.absarc(0, 0, 204e-5, 0, 2 * PI, false);
      shape.holes.push(hole);
      const depth = 158e-5;
      const g = new T2.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 24e-5, bevelSize: 22e-5, bevelSegments: 2, curveSegments: 5 });
      const pos = g.attributes.position, uv = g.attributes.uv;
      for (let j = 0; j < pos.count; j++) {
        const x = pos.getX(j), y = pos.getY(j);
        uv.setXY(j, 0.5 + x / 0.068, (y + 0.079) / 0.086);
        pos.setZ(j, pos.getZ(j) - depth * 0.5 + 1.16 * x * x - 0.21 * y * y);
      }
      g.computeVertexNormals();
      const label = document.createElement("canvas");
      label.width = 544;
      label.height = 688;
      const brush = label.getContext("2d");
      brush.setTransform(8, 0, 0, 8, 272, 56);
      brush.fillStyle = "#175039";
      brush.fillRect(-34, -7, 68, 86);
      brush.strokeStyle = "#b8aa74";
      brush.lineWidth = 0.48;
      brush.beginPath();
      brush.moveTo(0, 0);
      for (let [x, y] of pts) brush.lineTo(x * 0.91, -y * 0.963 + 0.92);
      brush.closePath();
      brush.stroke();
      brush.strokeStyle = "#326447";
      brush.lineWidth = 0.53;
      for (let j = 0; j < 12; j++) for (let k of [-1, 1]) {
        let y = 4.5 + 5 * j;
        brush.beginPath();
        brush.moveTo(0, y);
        brush.quadraticCurveTo(k * (y * 0.32), y + 9, k * (4 + y * 0.52), y + 13);
        brush.stroke();
      }
      brush.fillStyle = "#ebd9a1";
      brush.fillRect(-21, 39.6, 42, 10.6);
      brush.fillStyle = "#16362b";
      brush.font = "900 7.7px Arial";
      brush.textAlign = "center";
      brush.fillText("\u221234\xB0", 0, 47.55, 32.2);
      brush.fillStyle = "#ddc68c";
      brush.font = "bold 3.2px Arial";
      brush.fillText("\u041A \u0415 \u0414 \u0420", 0, 57.4);
      brush.lineWidth = 0.65;
      brush.strokeStyle = "#d3b778";
      brush.beginPath();
      brush.arc(0, 27, 6.15, 0, 2 * PI);
      brush.stroke();
      brush.beginPath();
      brush.moveTo(-5.4, 29.3);
      brush.lineTo(-1.5, 24.3);
      brush.lineTo(1.7, 28.8);
      brush.lineTo(3.35, 26.8);
      brush.lineTo(5.5, 29.6);
      brush.stroke();
      let seed = 23035;
      const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
      brush.setTransform(1, 0, 0, 1, 0, 0);
      for (let k = 0; k < 11700; k++) {
        brush.fillStyle = random() > 0.58 ? "#ecdaab29" : "#08161131";
        brush.fillRect(544 * random(), 688 * random(), 0.5 + 2.6 * random(), 0.9 + random());
      }
      const print = new T2.CanvasTexture(label);
      print.colorSpace = T2.SRGBColorSpace;
      print.anisotropy = 4;
      const paper = new T2.MeshStandardMaterial({ map: print, roughness: 0.88, metalness: 0 });
      const rim = new T2.MeshStandardMaterial({ color: 11245168, roughness: 0.9, metalness: 0 });
      const card = piece(tree, g, [paper, rim]);
      card.name = "Cedar \u2022 porous fibre stock";
      const holeRim = piece(tree, new T2.TorusGeometry(204e-5, 25e-5, 7, 24), rim, 0, 0, 91e-5);
      const knot = piece(tree, new T2.SphereGeometry(155e-5, 10, 7), cordMat, 0, 6e-4, 155e-5);
      knot.scale.y = 1.68;
      const front = V(), rear = V(), wire = V();
      const inv = mirror.quaternion.clone().invert();
      function swing() {
        link.copy(sim.link).applyQuaternion(inv);
        tree.position.copy(link).multiplyScalar(sim.L);
        tree.quaternion.copy(sim.bodyQ).premultiply(inv);
        for (let j = 0; j < 2; j++) {
          const side = j ? 1 : -1;
          front.set(side * 325e-5, -68e-5, 0);
          rear.set(side * 48e-5, 54e-5, side * 144e-5).applyQuaternion(tree.quaternion).add(tree.position);
          wire.subVectors(rear, front);
          const cord = cords[j];
          cord.scale.y = wire.length();
          cord.position.copy(front).lerp(rear, 0.5);
          cord.quaternion.setFromUnitVectors(upright, wire.normalize());
        }
      }
      swing.step = sim.step;
      swing.reset = () => {
        sim.reset();
        swing();
      };
      swing.checkpoint = () => {
        const restore = sim.checkpoint();
        return () => {
          restore();
          swing();
        };
      };
      swing();
      return swing;
    }
    const glassCentre = 0.326;
    function glassTop(x) {
      const r = abs(x - glassCentre) / 0.76;
      return 0.514 - 0.046 * r * r - 0.014 * r * r * r * r;
    }
    function glassOpening(x) {
      const d = abs(x - glassCentre), u2 = sat((d - 0.605) / 0.135);
      return glassTop(x) - 0.098 * (1 - sqrt(1 - u2 * u2)) - 0.48 * max(0, d - 0.74);
    }
    const interlayer = `
  float px=abs(glass.x-.326);
  float q=px/.76; q*=q;
  float drop=.514-.046*q-.014*q*q-glass.y;
  float uCorner=clamp((px-.605)/.135,0.,1.);
  float margin=drop-.098*(1.-sqrt(max(0.,1.-uCorner*uCorner)))-.48*max(0.,px-.74);
  float density=1.-smoothstep(.0,.104,drop);
  outside*=exp(-vec3(1.09,.812,.699)*density);
  // Ceramic dot transition inside the glazing. Keep the integrated ink
  // coverage stable once the rows get smaller than a screen pixel.
  if(margin<.016){
    vec2 grid=vec2(glass.x,margin)/.00255;
    grid.x+=.5*mod(floor(grid.y),2.);
    float ink=.51*(1.-smoothstep(.0,.015,margin));
    float spacing=length(fract(grid)-.5);
    float dotted=1.-smoothstep(ink-.16,ink+.16,spacing);
    float area=3.14159*ink*ink;
    outside*=1.-.86*mix(area,dotted,.58);
  }
`;
    function mouldMesh(parent, mat, name, n, k, point, flip = false) {
      const pos = [], indices = [];
      for (let i = 0; i <= n; i++) for (let j = 0; j <= k; j++) {
        pos.push(...point(i / n, j / k, i, j));
        if (i < n && j < k) {
          const a = i * (k + 1) + j, b = a + k + 1;
          if (flip) indices.push(a, a + 1, b, b, a + 1, b + 1);
          else indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = piece(parent, geo, mat);
      mesh.name = name;
      return mesh;
    }
    function fitHeader(c, cloth, trim, rubber, black) {
      const C = cos(paneTilt), S = sin(paneTilt);
      const edge = (x, t = 0, h2 = 0) => {
        const y = glassOpening(x) + t, z = paneZ + h2;
        return [x, 0.943 + C * y - S * z, -1.077 + S * y + C * z];
      };
      const xAt = (u2) => glassCentre + 1.595 * (u2 - 0.5);
      const layers = [
        [black, "Glass bond", [[0.06, -9e-3], [0.016, -9e-3], [2e-3, -5e-3], [0, 0], [1e-3, 3e-3], [7e-3, 6e-3], [0.046, 9e-3]]],
        [rubber, "Window reveal", [[0.027, 1e-3], [9e-3, 2e-3], [6e-3, 4e-3], [6e-3, 8e-3], [9e-3, 0.011], [0.015, 0.013], [0.031, 0.01]]]
      ];
      for (const [mat, name, ring] of layers) {
        mouldMesh(c, mat, name, 248, ring.length - 1, (u2, v, i, j) => edge(xAt(u2), ...ring[j]));
      }
      const section = [
        [-9e-3, 0.081, 0],
        [-8e-3, 0.031, 0],
        [2e-3, 0.013, 0],
        [0.011, 0.01, 0],
        [0.017, 0.011, 0],
        [0.025, 0.014, 0.025],
        [0.043, 0.018, 0.25],
        [0.088, 0.02, 0.76],
        [0.144, 0.028, 1],
        [0.18, 0.047, 1],
        [0.18, 0.106, 1],
        [-9e-3, 0.081, 0]
      ];
      mouldMesh(c, cloth, "Formed roof crossmember", 248, section.length - 1, (u2, v, i, j) => {
        const x = xAt(u2), [_, y, z] = edge(x, 0.012, 8e-3);
        const [dz, dy, h2] = section[j];
        return [x, mix(y + dy, 1.346 + dy - 0.03, h2), mix(z + dz, -0.728 + dz, h2)];
      });
      const cord = Array.from({ length: 89 }, (_, i) => edge(xAt(i / 88), 0.017, 0.014));
      line3(c, cord, 48e-4, trim, 136, 9);
    }
    function fitCowl(dash, vinyl, soft, black, rubber, trim) {
      const step = (lo, hi, x) => {
        const u2 = sat((x - lo) / (hi - lo));
        return u2 * u2 * (3 - 2 * u2);
      };
      const edge = (x) => -0.715 + 0.016 * bell(x, driverAxisX + 0.04, 0.181) + 0.022 * bell(x, 0.376, 0.127) - 0.018 * bell(x, 0.695, 0.18) - 0.023 * step(0.646, 0.811, abs(x - 0.338));
      const centerSlot = (x) => -1.026 + 0.036 * ((x - 0.326) / 0.779) ** 2;
      const tray = (x, z) => {
        const dx = abs(x - 0.728) - 0.199, dz = abs(z + 0.864 - 0.019 * (x - 0.72)) - 0.045;
        return Math.hypot(max(0, dx), max(0, dz)) + min(max(dx, dz), 0) - 0.027;
      };
      const plane = (x, z) => {
        const d = (x - 0.325) / 0.79;
        const t = sat((-z - 0.73) / 0.369);
        const roll = bell(x, 0.315, 0.126) * bell(z, -0.75, 0.224);
        const rim = tray(x, z);
        const seam = 37e-4 * bell(rim, 0.012, 0.012);
        return 0.931 + 0.019 * roll + 0.01 * bell(x, driverAxisX - 0.018, 0.179) - 0.018 * d * d * d * d + 7e-3 * sin(PI * t) - 0.022 * t * t + 4e-3 * bell(x, 0.48, 0.06) - 0.0145 * (1 - step(-0.019, 8e-3, rim)) + seam - 45e-4 * bell(z, centerSlot(x), 0.019);
      };
      const inside = 0.204, breadth = 1.633, at = (k, d) => k < 0 ? d - 0.491 : 1.142 - d;
      const cubic = (a, b, c, d, t) => mix(mix(mix(a, b, t), mix(b, c, t), t), mix(mix(b, c, t), mix(c, d, t), t), t);
      function corner(k) {
        const depth = (d) => -edge(at(k, d)), end = depth(inside);
        const p = (s) => 0.084 + (s - 0.636) * Math.tan(0.48) + 7e-3 / cos(0.48);
        const endSlope = (depth(inside + 1e-4) - depth(inside - 1e-4)) / 2e-4;
        const path = (t) => {
          if (t < 0) {
            if (t >= -1) {
              const s = mix(0.569, 0.692, t + 1);
              return [p(s), s];
            }
            const f = t + 2;
            return [
              cubic(0.049, 0.049, p(0.569) - 0.013 * Math.tan(0.48), p(0.569), f),
              cubic(0.487, 0.53, 0.556, 0.569, f)
            ];
          }
          return [
            cubic(p(0.692), p(0.692) + 0.022 * Math.tan(0.48), inside - 0.042, inside, t),
            cubic(0.692, 0.714, end - 0.042 * endSlope, end, t)
          ];
        };
        const rows = [];
        function add(t) {
          const [d, s] = path(t), a = path(t - 1e-4), b = path(t + 1e-4);
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const nd = (b[1] - a[1]) / l, ns = (b[0] - a[0]) / l;
          const r = mix(0.022, 0.03, step(0.02, 0.85, t));
          const x = at(k, d), blend = step(0.02, 0.94, t);
          const y = mix(0.9295, plane(x, -s - r), blend);
          const gap = 145e-5 * bell(t, 0.48, 0.012);
          const cap = (u2, v, i, j) => {
            let D = d, S = s, Y = y;
            if (j < 3) {
              const inset = [0.03, 4e-3, 0][j] + gap;
              D -= nd * inset;
              S += ns * inset;
              Y = [0.796, 0.813, y - r - 0.01][j];
            } else if (j <= 11) {
              const arc = (11 - j) * PI / 16, offset = r * (1 - sin(arc)) + gap * sin(arc);
              D -= nd * offset;
              S += ns * offset;
              Y -= r * (1 - cos(arc)) + gap * cos(arc);
            } else {
              const f = (j - 11) / 18;
              const U = max(0, (t - 0.24) / 0.76);
              const outerD = mix(0.022, inside, U);
              const outerS = t < 0 ? s + 0.015 : mix(0.707, 0.831, min(1, t / 0.24));
              D = mix(d - nd * r, outerD, f);
              S = mix(s + ns * r, outerS, f);
              const w2 = mix(blend, step(0.01, 0.24, t), step(0, 1, f));
              Y = mix(0.9295, plane(at(k, D), -S), w2) - gap * (1 - step(0.52, 0.98, f));
            }
            return [at(k, D), Y, -S];
          };
          rows.push({ cap, t });
        }
        for (let i = 0; i < 32; i++) add(-2 + i / 16);
        for (let i = 0; i <= 100; i++) add(i * 0.01);
        const strip = rows.map((a) => a.cap);
        mouldMesh(dash, vinyl, "Fitted corner", strip.length - 1, 29, (u2, v, i, j) => strip[i](u2, v, i, j), k > 0);
      }
      corner(-1);
      corner(1);
      const x0 = at(-1, inside), x1 = at(1, inside);
      mouldMesh(dash, vinyl, "Contoured crash pad and passenger recess", 166, 29, (u2, v, i, j) => {
        const x = mix(x0, x1, u2), r = 0.03, nose = edge(x) - r;
        let y = plane(x, nose), z = nose;
        if (j === 0) return [x, 0.796, nose];
        if (j === 1) return [x, 0.813, nose + 0.026];
        if (j === 2) return [x, y - r - 0.01, nose + r];
        if (j <= 11) {
          const a = PI * 0.5 * (11 - j) / 8;
          y -= r * (1 - cos(a));
          z += r * sin(a);
        } else {
          z = mix(nose, -0.831, (j - 11) / 18);
          y = plane(x, z);
        }
        return [x, y, z];
      });
      const shelf = [
        ...Array.from({ length: 76 }, (_, i) => at(-1, mix(0.022, inside, i / 76))),
        ...Array.from({ length: 166 }, (_, i) => mix(x0, x1, i / 166)),
        ...Array.from({ length: 77 }, (_, i) => at(1, mix(inside, 0.022, i / 76)))
      ];
      mouldMesh(dash, vinyl, "Demister shelf", shelf.length - 1, 48, (u2, v, i, j) => {
        const x = shelf[i], z = mix(-0.831, -1.135, v);
        return [x, plane(x, z), z];
      });
      const outline = new T.CatmullRomCurve3([
        [-0.233, 0.899, -0.698],
        [-0.214, 0.936, -0.674],
        [-0.177, 0.98, -0.649],
        [-0.126, 0.997, -0.637],
        [-0.044, 1.003, -0.63],
        [0.041, 1.002, -0.631],
        [0.115, 0.996, -0.638],
        [0.166, 0.978, -0.649],
        [0.199, 0.945, -0.671],
        [0.227, 0.91, -0.698]
      ].map((p) => V(...p)));
      const profile = [[0.013, -0.024], [4e-3, -0.021], [-2e-3, -0.016], [-3e-3, -0.01], [-1e-3, -5e-3], [3e-3, -2e-3], [9e-3, 0]];
      function hood(u2, j) {
        const p = outline.getPoint(u2), x = driverAxisX + p.x, y = p.y, z = p.z;
        if (j <= 6) return [x, y + profile[j][1], z - profile[j][0]];
        const s = (j - 6) / 28, xx = x + 0.092 * s * p.x, zz = mix(z - 9e-3, -0.992 + 0.033 * (p.x / 0.231) ** 2, s);
        const yy = mix(y, plane(xx, zz) - 8e-3, step(0.025, 0.99, s));
        return [xx, yy + 5e-3 * sin(PI * s), zz];
      }
      mouldMesh(dash, soft, "Instrument hood and rolled leading edge", 78, 34, (u2, v, i, j) => hood(u2, j));
      mouldMesh(dash, black, "Instrument hood liner and back wall", 78, 14, (u2, v, i, j) => {
        const [x, y, z] = hood(u2, 0);
        if (j <= 6) return [x, y - 3e-3 * j / 6, z - 0.104 * j / 6];
        const a = min(1, (j - 6) / 6) * PI * 0.5;
        return [x, y - 3e-3 - 0.012 * (1 - cos(a)) - 0.066 * max(0, j - 12), z - 0.104 - 0.012 * sin(a)];
      }, true);
      mouldMesh(dash, black, "Instrument hood rear return", 78, 1, (u2, v) => {
        const [x, y, z] = hood(u2, 17);
        return [x, y - 0.105 * v, z];
      }, true);
      const seamPoints = Array.from({ length: 48 }, (_, i) => hood(i / 47, 0));
      line3(dash, seamPoints, 26e-4, rubber, 56, 7);
      function grille(x02, x12, f, n) {
        const G = (u2, v, h2 = 0) => {
          const x = mix(x02, x12, u2), z = f(x) + v * (0.0205 - 6e-3 * abs(2 * u2 - 1) ** 10);
          return [x, plane(x, z) + h2, z];
        };
        mouldMesh(dash, black, "Defrost vent recess", n + 2, 10, (u2, v, i, j) => {
          const lip = i === 0 || i === n + 2 || j === 0 || j === 10;
          const dx = 9e-4 / (x12 - x02);
          return G(i === 0 ? -dx : i === n + 2 ? 1 + dx : (i - 1) / n, j === 0 ? 1.06 : j === 10 ? -1.06 : 1 - (j - 1) * 0.25, lip ? -1e-3 : 17e-4);
        });
        for (const v of [-1, 1]) {
          line3(dash, Array.from({ length: 12 }, (_, i) => G(i / 11, v, 15e-4)), 195e-5, trim, 28, 5);
        }
        for (let j = 0; j < 4; j++) mouldMesh(dash, trim, "Demister vane", n, 3, (u2, v, i, l) => {
          const q = [[-0.074, 2e-3], [-0.035, 4e-3], [0.016, 5e-3], [0.074, 28e-4]][l];
          return G(0.012 + 0.976 * u2, 0.61 - j * 0.412 - q[0], q[1]);
        });
      }
      grille(-0.331, 0.181, centerSlot, 42);
      grille(0.212, 0.517, centerSlot, 25);
      grille(0.547, 0.968, centerSlot, 36);
      for (const side of [-1, 1]) {
        const x = side < 0 ? -0.378 : 1.027;
        grille(x - 0.043, x + 0.043, (v) => -0.897 + side * (v - x) * 0.35, 10);
      }
      const bead = Array.from({ length: 32 }, (_, i) => {
        const x = mix(-0.448, 1.124, i / 31), z = -1.071 + 7e-3 * ((x - 0.326) / 0.77) ** 2;
        return [x, plane(x, z) + 15e-4, z];
      });
      line3(dash, bead, 68e-4, rubber, 54, 10);
    }
    function fitWipers(base, box, barrel, black, trim, rubber, steel) {
      const wipers = [];
      const sill = (x) => {
        const u2 = abs(x - 0.325) / 0.78;
        return -0.011 + 7e-3 * u2 * u2 + 0.035 * u2 ** 26;
      };
      const channel = [[-0.099, 0.025], [-0.029, 0.018], [-9e-3, 0.013], [-2e-3, 7e-3], [0, 0], [-3e-3, -5e-3], [-0.012, -0.012], [-0.092, -8e-3]];
      mouldMesh(base, rubber, "Scuttle and glass gasket", 150, channel.length - 1, (u2, v, i, j) => {
        const x = mix(-0.472, 1.128, u2);
        return [x, sill(x) + channel[j][0], channel[j][1]];
      });
      const section = [[-0.5, -0.29], [-0.38, -0.5], [0.38, -0.5], [0.5, -0.29], [0.5, 0.29], [0.38, 0.5], [-0.38, 0.5], [-0.5, 0.29], [-0.5, -0.29]];
      function beam(p, m, name, steps) {
        const n = steps.length;
        const rows = steps.map(([x, y, z, w2, h2], i) => {
          const a = steps[max(0, i - 1)], b = steps[min(n - 1, i + 1)];
          const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
          return [x, y, z, w2, h2, -sin(angle), cos(angle)];
        });
        const ends = [[...rows[0]], [...rows[n - 1]]];
        for (const a of ends) {
          a[3] = 2e-4;
          a[4] = 2e-4;
        }
        rows.unshift(ends[0]);
        rows.push(ends[1]);
        mouldMesh(p, m, name, n + 1, 8, (u2, v, i, j) => {
          const [x, y, z, w2, h2, dx, dy] = rows[i], [a, b] = section[j];
          return [x + w2 * a * dx, y + w2 * a * dy, z + b * h2];
        }, true);
      }
      function join(p) {
        const cache = /* @__PURE__ */ new Map();
        p.updateMatrixWorld(true);
        const local = new T.Matrix4().copy(p.matrixWorld).invert(), a = new T.Matrix4();
        p.traverse((o) => {
          if (!o.isMesh) return;
          const g = o.geometry;
          a.multiplyMatrices(local, o.matrixWorld);
          g.applyMatrix4(a);
          if (!cache.has(o.material)) cache.set(o.material, { xyz: [], normal: [], indices: [] });
          const set = cache.get(o.material), offset = set.xyz.length / 3;
          set.xyz.push(...g.attributes.position.array);
          set.normal.push(...g.attributes.normal.array);
          if (g.index) {
            for (const i of g.index.array) set.indices.push(i + offset);
          } else {
            for (let i = 0; i < g.attributes.position.count; i++) set.indices.push(i + offset);
          }
          g.dispose();
        });
        p.clear();
        for (const [m, set] of cache) {
          const g = new T.BufferGeometry();
          g.setAttribute("position", new T.Float32BufferAttribute(set.xyz, 3));
          g.setAttribute("normal", new T.Float32BufferAttribute(set.normal, 3));
          g.setIndex(set.indices);
          piece(p, g, m);
        }
      }
      for (let i = 0; i < 2; i++) {
        const { pivotX, pivotY, halfBlade: L, bladeCross: Y } = blades[i];
        const w2 = group(base, pivotX, pivotY, paneZ);
        w2.name = i ? "Passenger wiper" : "Driver wiper";
        const p = group(w2);
        p.rotation.z = bladeCant;
        const X = bladeAlong, bend = Y / 0.069, span = L / 0.214;
        barrel(base, rubber, pivotX, pivotY, paneZ - 0.013, 0.021, 0.014);
        barrel(p, steel, 0, 0, -0.021, 9e-3, 0.025);
        barrel(p, trim, 0, 0, -0.029, 0.016, 0.018);
        barrel(p, black, 0, 0, -0.039, 0.011, 6e-3);
        beam(p, trim, "Spring housing", [
          [-5e-3, -1e-3, -0.029, 0.029, 0.016],
          [0.012, 3e-3 * bend, -0.029, 0.03, 0.017],
          [0.071, 0.021 * bend, -0.031, 0.02, 0.013],
          [0.088, 0.024 * bend, -0.032, 0.017, 0.012]
        ]);
        barrel(p, steel, 0.077, 0.022 * bend, -0.032, 6e-3, 0.02);
        beam(p, trim, "Pressed arm", [
          [0.076, 0.022 * bend, -0.032, 0.014, 9e-3],
          [0.092, 0.026 * bend, -0.033, 0.013, 85e-4],
          [X - 0.065, Y - 0.035 * bend, -0.035, 0.0105, 7e-3],
          [X - 0.037, Y - 0.032 * bend, -0.035, 0.01, 7e-3],
          [X - 0.022, Y - 0.024 * bend, -0.035, 0.01, 7e-3],
          [X - 0.012, Y - 8e-3 * bend, -0.034, 0.01, 7e-3],
          [X - 3e-3, Y - 2e-3 * bend, -0.033, 0.011, 7e-3],
          [X + 6e-3, Y, -0.032, 0.011, 8e-3]
        ]);
        const b = group(p, X, Y, 0);
        box(b, black, 0, 0, -24e-4, 2 * L, 66e-4, 48e-4, 9e-4);
        box(b, rubber, 0, 0, -7e-3, 2 * L - 2e-3, 0.011, 6e-3, 14e-4);
        box(b, steel, 0, 0, -9e-3, 2 * L - 4e-3, 0.012, 2e-3, 8e-4);
        for (const s of [-1, 1]) {
          box(b, trim, s * (L - 6e-3), 0, -6e-3, 0.012, 0.012, 0.01, 2e-3);
          const at = s * L * 0.59;
          beam(b, trim, "Articulated secondary yoke", [
            [at - 0.076 * span, 0, -0.01, 72e-4, 42e-4],
            [at - 0.061 * span, 0, -0.014, 8e-3, 42e-4],
            [at - 0.016 * span, 0, -0.018, 8e-3, 5e-3],
            [at + 0.016 * span, 0, -0.018, 8e-3, 5e-3],
            [at + 0.061 * span, 0, -0.014, 8e-3, 42e-4],
            [at + 0.076 * span, 0, -0.01, 72e-4, 42e-4]
          ]);
          for (const d of [-1, 1]) box(b, trim, at + d * 0.076 * span, 0, -0.011, 0.01, 0.013, 8e-3, 1e-3);
          box(b, steel, at, 0, -0.018, 9e-3, 0.012, 9e-3, 2e-3);
        }
        beam(b, trim, "Main blade carrier", [
          [-0.59 * L, 0, -0.018, 0.01, 5e-3],
          [-0.48 * L, 0, -0.022, 0.01, 6e-3],
          [-0.057, 0, -0.026, 0.011, 6e-3],
          [0, 0, -0.027, 0.013, 6e-3],
          [0.057, 0, -0.026, 0.011, 6e-3],
          [0.48 * L, 0, -0.022, 0.01, 6e-3],
          [0.59 * L, 0, -0.018, 0.01, 5e-3]
        ]);
        box(b, rubber, 0, 0, -0.024, 0.046, 0.017, 0.023, 3e-3);
        box(b, trim, 4e-3, 0, -0.032, 0.028, 0.019, 0.011, 3e-3);
        join(w2);
        w2.userData.blurBlade = i;
        wipers.push(w2);
      }
      return wipers;
    }
    const driverAxisX = -0.05;
    function buildInterior() {
      const c = cabin, mat = (color, roughness = 0.44, metalness = 0.02, extras = {}) => new T.MeshStandardMaterial({ color, roughness, metalness, ...extras });
      const finish = cabinFinish(T);
      const rubber = finish(mat(1184532, 0.734), [0.118, 0.088, 0.062, 0.16]), black = mat(592137, 0.91), silver = finish(mat(9145224, 0.342, 0.64), [0.061, 0.012, 0.017, 0.127]), steel = finish(mat(3421236, 0.322, 0.53), [0.068, 0.022, 0.028, 0.157]), trim = finish(mat(1775896, 0.546), [0.122, 0.087, 0.078, 0.247], [0.94, 0.76, 0]), plastic = finish(mat(2237222, 0.62), [0.113, 0.13, 0.087, 0.19], [0.48, 0.5, 0]), cloth = mat(3157293, 0.89);
      const vinyl = finish(mat(2236704, 0.548, 0.02), [0.211, 0.245, 0.138, 0.275], [0.64, 0.55, 1], false, 0.186), cushion = finish(mat(2434086, 0.54, 0.016), [0.236, 0.237, 0.16, 0.28], [0.93, 1, 0.51]), soft = finish(mat(1841947, 0.626, 0.017), [0.184, 0.177, 0.146, 0.204], [0.6, 0.57, 0.72]), doorSkin = finish(mat(2302498, 0.52, 0.02), [0.246, 0.212, 0.109, 0.282], [1, 0.94, 1], false, 0.358), doorPull = finish(mat(2236961, 0.466, 0.015), [0.184, 0.175, 0.094, 0.237], [1, 0.97, 0], false, 0.38), knob = finish(mat(2302501, 0.447, 0.016), [0.16, 0.19, 0.107, 0.232], [0, 0, 0], true);
      function box(p, m, x, y, z, w2, h2, d, r = 2e-3, rx = 0, ry = 0, rz = 0) {
        let geo = r > 0 ? new RoundedBoxGeometry(w2, h2, d, r > 0.01 ? 3 : 1, r) : new T.BoxGeometry(w2, h2, d);
        let a = piece(p, geo, m, x, y, z);
        a.rotation.set(rx, ry, rz, "YXZ");
        return a;
      }
      function barrel(p, m, x, y, z, r, d, rx = PI / 2) {
        let a = piece(p, new T.CylinderGeometry(r, r, d, 40), m, x, y, z);
        a.rotation.x = rx;
        return a;
      }
      if (phoneLayout) box(c, black, 0.326, 0.466, -0.937, 1.63, 0.69, 0.27, 5e-3);
      else {
        box(c, black, 0.639, 0.466, -0.937, 1.004, 0.69, 0.27, 5e-3);
        const felt = new T.MeshLambertMaterial({ color: 526345 });
        const board = [
          [0.29, -0.826],
          [0.35, -0.868],
          [0.421, -0.937],
          [0.463, -0.972],
          [0.488, -0.978],
          [0.58, -0.974],
          [0.635, -0.95],
          [0.708, -0.912],
          [0.816, -0.909]
        ];
        mouldMesh(c, felt, "Recessed driver footwell", 32, board.length - 1, (u2, v, i, j) => {
          const [y, z] = board[j], x = mix(-0.49, 0.18, u2);
          const well = smoothEdge(-0.416, -0.326, x) * (1 - smoothEdge(0.052, 0.15, x));
          return [x, y, mix(-0.812, z, well)];
        });
      }
      box(c, rubber, -0.417, 0.577, -0.924, 0.085, 0.648, 0.205);
      const dash = group(c);
      dash.name = "Moulded dashboard";
      fitCowl(dash, vinyl, soft, black, rubber, trim);
      box(dash, soft, 0.349, 0.769, -0.919, 1.564, 0.177, 0.36, 0.027);
      if (phoneLayout) box(dash, black, 0.349, 0.675, -0.982, 1.536, 0.284, 0.347, 0.024);
      else box(dash, black, 0.627, 0.675, -0.982, 0.98, 0.284, 0.347, 0.024);
      box(dash, trim, 0.35, 0.777, -0.748, 1.56, 0.011, 0.024, 25e-4);
      const dashAccentMat = new T.MeshStandardMaterial({
        color: 0xc4281c,
        emissive: 0xc4281c,
        emissiveIntensity: 0.34,
        roughness: 0.36,
        metalness: 0.28
      });
      const dashAccentMesh = box(dash, dashAccentMat, 0.35, 0.777, -0.734, 1.54, 0.0045, 0.004, 1e-3);
      dashAccentMesh.name = "Trim accent strip";
      dashAccentMesh.userData.noMerge = true;
      dashAccentMesh.visible = false;
      const knee = phoneLayout ? [
        [0.562, -0.815],
        [0.591, -0.782],
        [0.623, -0.753],
        [0.646, -0.741],
        [0.672, -0.735],
        [0.702, -0.733],
        [0.75, -0.734],
        [0.763, -0.736],
        [0.771, -0.742],
        [0.774, -0.751]
      ] : [
        [0.627, -0.989],
        [0.631, -0.945],
        [0.64, -0.88],
        [0.655, -0.817],
        [0.665, -0.787],
        [0.676, -0.761],
        [0.688, -0.747],
        [0.703, -0.739],
        [0.714, -0.736],
        [0.731, -0.736],
        [0.734, -0.739],
        [0.737, -0.736],
        [0.75, -0.735],
        [0.762, -0.737],
        [0.77, -0.743],
        [0.774, -0.751]
      ];
      const lowerTrim = phoneLayout ? soft : finish(mat(1315860, 0.91, 0), [0.164, 0.121, 0.081, 0.123], [0.42, 0.27, 0.28], false, 0.108);
      mouldMesh(dash, lowerTrim, "Driver knee bolster", 34, knee.length - 1, (u2, v, i, j) => {
        const [y, z] = knee[j], xx = mix(-0.438, 0.169, u2);
        return [xx, y, z - 0.015 * pow(1 - u2, 22) - 2e-3 * pow(u2, 7)];
      });
      box(dash, vinyl, 0.816, 0.675, -0.783, 0.535, 0.186, 0.154, 0.016, 0.027);
      box(dash, black, 0.764, 0.734, -0.695, 0.115, 0.033, 0.02, 4e-3);
      box(dash, trim, 0.764, 0.733, -0.681, 0.081, 0.017, 7e-3);
      barrel(dash, silver, 0.808, 0.733, -0.678, 5e-3, 6e-3);
      box(dash, black, 0.808, 0.733, -0.674, 5e-3, 15e-4, 1e-3);
      function doorRegister(door, k) {
        const pod = group(door, -k * 0.636, 0.86, 0.084);
        pod.name = "Door air register";
        pod.rotation.y = k * 0.48;
        box(pod, trim, 0, 0, 5e-3, 0.143, 0.083, 0.012, 45e-4);
        box(pod, black, 0, 3e-3, 0.01, 0.135, 0.07, 5e-3, 24e-4);
        for (let j = -4; j <= 4; j++)
          box(pod, rubber, 0.014 * j, 4e-3, 0.013, 15e-4, 0.061, 4e-3, 5e-4, 0, k * 0.22);
        for (let j = -2; j <= 2; j++) {
          box(pod, plastic, 0, 4e-3 + 0.01145 * j, 0.016, 0.131, 34e-4, 0.011, 135e-5, -0.18);
        }
        box(pod, trim, 3e-3, 4e-3, 0.021, 0.032, 0.011, 0.01, 3e-3, -0.12);
        box(pod, plastic, 3e-3, 56e-4, 0.026, 0.027, 26e-4, 2e-3, 8e-4);
        box(pod, black, 0, -0.034, 0.011, 0.047, 9e-3, 4e-3, 15e-4);
        box(pod, knob, 0, -0.034, 0.014, 0.025, 8e-3, 6e-3, 25e-4);
        for (let j = -4; j <= 4; j++) box(pod, trim, 245e-5 * j, -0.034, 0.017, 11e-4, 55e-4, 12e-4, 45e-5);
        for (const s of [-1, 1]) box(pod, steel, s * 0.018, -0.034, 0.013, 2e-3, 16e-4, 55e-5, 15e-5);
      }
      const stack = buildRadio(T, c);
      stack.traverse((o) => {
        if (!o.isMesh || o.material.emissiveMap || o.material.roughness > 0.75) return;
        const m = o.material;
        m.roughness += m.metalness > 0.3 ? 0.054 : 0.121;
        finish(m, [0.117, m.metalness > 0.3 ? 0.028 : 0.096, 0.052, 0.223], [0.85, 0.54, 0]);
      });
      const dials = group(dash, driverAxisX, 0.895, -0.688);
      dials.rotation.x = -0.215;
      box(dials, black, 0, 0, -0.045, 0.355, 0.154, 0.075, 0.025);
      const instrumentUpdate = buildCluster(T, dials);
      for (let side of [-1, 1]) box(dash, rubber, driverAxisX + 0.178 * side, 0.882, -0.681, 0.032, 0.133, 0.107, 0.012, 0.02, 0, 0.13 * side);
      for (const side of [-1, 1]) {
        const slot = group(dash, driverAxisX + side * 0.208, 0.858, -0.68);
        slot.rotation.y = -side * 0.23;
        box(slot, soft, 0, 0, -0.024, 0.059, 0.095, 0.064, 8e-3);
        box(slot, trim, 0, 0, 7e-3, 0.042, 0.08, 9e-3, 4e-3);
        box(slot, black, 0, 5e-4, 0.011, 0.035, 0.073, 4e-3, 17e-4);
        box(slot, rubber, 0, -3e-3, 0.013, 0.014, 0.058, 3e-3, 1e-3);
        box(slot, trim, 0, -5e-3, 0.02, 0.027, 0.012, 0.015, 3e-3, -0.14);
        box(slot, plastic, 0, -4e-3, 0.027, 0.023, 2e-3, 1e-3, 4e-4);
        for (let j = 0; j < 3; j++) box(slot, steel, -side * 0.013, 0.022 - j * 0.022, 0.013, 3e-3, 1e-3, 7e-4, 25e-5);
      }
      const hub = group(c, driverAxisX, 0.84, -0.485);
      hub.rotation.x = -0.35;
      barrel(hub, trim, 0, 0, -0.121, 0.066, 0.148);
      box(hub, soft, 0, -0.02, -0.159, 0.176, 0.122, 0.16, 0.029);
      for (let k of [-1, 1]) {
        line3(hub, [[k * 0.042, 0, -0.112], [k * 0.114, -6e-3, -0.084], [k * 0.198, 0.016, -0.078]], 7e-3, trim);
        box(hub, rubber, k * 0.202, 0.019, -0.079, 0.061, 0.021, 0.021, 8e-3, 0, 0, k * 0.22);
      }
      if (phoneLayout) {
        for (const side of [-1, 1]) {
          const leg = piece(c, new T.SphereGeometry(1, 36, 22), cloth, driverAxisX + side * 0.121, 0.523, -0.242);
          leg.scale.set(0.108, 0.105, 0.345);
          leg.rotation.x = 0.114;
          leg.rotation.y = -side * 0.106;
        }
      } else {
        const rows = [
          [0.15, 0.516, 0.105, 0.087, 0.072],
          [0.03, 0.519, 0.111, 0.094, 0.084],
          [-0.1, 0.522, 0.119, 0.099, 0.085],
          [-0.21, 0.53, 0.127, 0.097, 0.083],
          [-0.3, 0.539, 0.137, 0.093, 0.079],
          [-0.366, 0.545, 0.141, 0.087, 0.074],
          [-0.404, 0.547, 0.143, 0.083, 0.073],
          [-0.436, 0.544, 0.142, 0.081, 0.071],
          [-0.463, 0.535, 0.138, 0.077, 0.069],
          [-0.492, 0.521, 0.133, 0.073, 0.065],
          [-0.533, 0.493, 0.123, 0.068, 0.064],
          [-0.589, 0.454, 0.109, 0.066, 0.062],
          [-0.644, 0.421, 0.098, 0.059, 0.055],
          [-0.683, 0.403, 0.094, 0.057, 0.055],
          [-0.701, 0.401, 0.093, 0.058, 0.056],
          [-0.706, 0.398, 0.092, 0.047, 0.045],
          [-0.747, 0.392, 0.091, 0.048, 0.05],
          [-0.796, 0.401, 0.09, 0.052, 0.045],
          [-0.841, 0.419, 0.089, 0.053, 0.041],
          [-0.88, 0.45, 0.089, 0.048, 0.033],
          [-0.895, 0.462, 0.089, 0.035, 0.021],
          [-0.901, 0.467, 0.089, 1e-3, 1e-3]
        ];
        const fabric = new T.MeshLambertMaterial({ color: 2105638, vertexColors: true });
        const sections = 32;
        for (const side of [-1, 1]) {
          const colors = [];
          const leg = mouldMesh(c, fabric, side < 0 ? "Driver left leg" : "Driver right leg", sections, rows.length - 1, (u2, v, i, j) => {
            const [z, y, x, w2, h2] = rows[j], t = u2 * 2 * PI, s = sin(t), n = cos(t);
            const folds = j > 0 && j < 15 ? 32e-4 * sin(j * 2.7 + side * 0.81 + s * 2.6 + n * 0.49) : 0;
            const seam = j < 15 ? 18e-4 * pow(max(0, side * s), 18) : 0;
            const tone = j < 15 ? 1 + folds * 28 : 0.12;
            colors.push(tone, tone, tone);
            return [driverAxisX + side * x + s * (w2 + folds + seam), y + n * (h2 + folds), z];
          });
          const g2 = leg.geometry, normal2 = g2.attributes.normal;
          for (let j = 0; j < rows.length; j++) {
            const end = sections * rows.length + j;
            const avg = V().fromBufferAttribute(normal2, j).add(V().fromBufferAttribute(normal2, end)).normalize();
            for (const k of [j, end]) normal2.setXYZ(k, avg.x, avg.y, avg.z);
          }
          g2.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
        }
      }
      const rim = buildWheel(T, hub), moveHands = buildArms(T, c, {});
      const worn = /* @__PURE__ */ new Set();
      rim.traverse((o) => {
        if (!o.isMesh || !o.material.normalMap || worn.has(o.material)) return;
        worn.add(o.material);
        const grip = o.name === "Hand-finished rim";
        o.material.roughness = grip ? 0.546 : Math.min(0.729, o.material.roughness + 0.132);
        finish(o.material, [0.153, 0.076, 0.087, 0.2], [grip ? 1 : 0.22, 0, 0], true);
      });
      box(c, soft, 0.336, 0.474, -0.317, 0.299, 0.184, 0.917, 0.036, -0.1);
      box(c, trim, 0.32, 0.567, -0.448, 0.238, 0.052, 0.271, 0.016, -0.107);
      box(c, black, 0.32, 0.599, -0.394, 0.166, 0.012, 0.146, 6e-3, -0.1);
      for (let i = 0; i < 6; i++) box(c, cushion, 0.32 + 5e-3 * sin(i), 0.6 + i * 8e-3, -0.386, 0.153 - 0.017 * i, 0.019, 0.118 - 0.014 * i, 9e-3, -0.15, 0.058 * sin(i));
      const shift = group(c, 0.32, 0.662, -0.385);
      barrel(shift, steel, 0, -0.021, 0, 0.012, 0.047, 0);
      piece(shift, new T.SphereGeometry(0.027, 32, 20), knob).scale.set(1, 1.23, 1.06);
      barrel(shift, silver, 0, 0.027, 5e-3, 0.021, 3e-3, 0.24);
      const gc = document.createElement("canvas");
      gc.width = 256;
      gc.height = 256;
      const g = gc.getContext("2d");
      g.fillStyle = "#101010";
      g.fillRect(0, 0, 256, 256);
      g.strokeStyle = g.fillStyle = "#dddddc";
      g.font = "34px Arial";
      g.lineWidth = 6;
      g.fillText("1    3    5", 48, 76);
      g.fillText("2    4    R", 48, 211);
      g.fillRect(56, 126, 144, 6);
      for (let i = 0; i < 3; i++) g.fillRect(56 + 68 * i, 86, 6, 84);
      const gearTx = new T.CanvasTexture(gc);
      gearTx.colorSpace = T.SRGBColorSpace;
      let top = piece(shift, new T.CircleGeometry(0.019, 36), mat(16777215, 0.34, 0.1, { map: gearTx }), 0, 0.03, 6e-3);
      top.rotation.x = -1.33;
      for (let k of [-1, 1]) for (let i = 0; i < 2; i++) box(c, trim, 0.32 + k * 0.1, 0.582, -0.378 + i * 0.054, 0.029, 0.018, 0.044, 3e-3, -0.12);
      box(c, vinyl, 0.336, 0.564, 0.015, 0.187, 0.081, 0.339, 0.028);
      const parkMount = group(c, 0.286, 0.587, -0.014);
      box(parkMount, black, 0, 9e-3, -0.038, 0.066, 0.029, 0.173, 0.013);
      box(parkMount, rubber, 0, 0.022, -0.022, 0.052, 0.041, 0.101, 0.016);
      const parkLever = group(parkMount);
      parkLever.name = "Handbrake";
      box(parkLever, steel, 0, 0, -0.091, 0.022, 0.026, 0.186, 6e-3);
      for (let i = 0; i < 7; i++) {
        const h2 = 0.053 - i * 3e-3;
        box(parkLever, cushion, 0, 2e-3, -0.028 - i * 0.018, h2 * 0.92, h2, 0.028, 9e-3);
      }
      barrel(parkLever, trim, 0, 0, -0.164, 0.018, 0.039);
      barrel(parkLever, soft, 0, 0, -0.242, 0.0185, 0.135);
      for (let z of [-0.181, -0.185, -0.292, -0.303]) barrel(parkLever, trim, 0, 0, z, 0.019, 2e-3);
      barrel(parkLever, rubber, 0, 0, -0.309, 0.016, 9e-3);
      const parkButton = barrel(parkLever, steel, 0, 0, -0.319, 82e-4, 0.018);
      const parkTarget = V();
      for (let k of [-1, 1]) {
        const xs = k < 0 ? -0.491 : 1.142;
        const door = group(c, xs, 0, 0);
        door.rotation.y = k < 0 ? PI / 2 : -PI / 2;
        const D = (m, x, y, z, w2, h2, d, r = 2e-3, ang = 0) => box(door, m, -k * x, y, z, w2, h2, d, r, 0, 0, -k * ang);
        D(soft, 0.14, 0.561, -6e-3, 1.861, 0.726, 0.048, 0.019);
        D(black, 0.63, 0.604, -0.027, 0.825, 0.577, 0.062, 0.015);
        D(rubber, 0.04, 0.777, 0.018, 1.826, 0.117, 0.038, 7e-3);
        D(doorSkin, 0.04, 0.867, 0.021, 1.861, 0.127, 0.059, 0.025);
        doorRegister(door, k);
        D(rubber, 0.105, 0.928, 6e-3, 1.936, 0.014, 0.028, 5e-3);
        D(rubber, 0.108, 0.939, 2e-3, 1.934, 0.012, 0.014, 3e-3);
        D(steel, 0.114, 0.932, 0.021, 1.902, 5e-3, 6e-3, 1e-3);
        D(soft, 0.035, 0.67, 0.029, 1.74, 0.244, 0.019, 9e-3);
        for (let j = 0; j < 10; j++) D(cushion, 0.054, 0.775 - j * 0.023, 0.04, 1.69, 0.022, 9e-3, 4e-3);
        D(rubber, 0.016, 0.799, 0.041, 1.74, 7e-3, 8e-3);
        D(rubber, 0.603, 0.751, 0.045, 0.147, 0.053, 0.012, 6e-3);
        D(black, 0.603, 0.751, 0.052, 0.134, 0.042, 6e-3, 3e-3);
        D(trim, 0.599, 0.753, 0.057, 0.108, 0.015, 0.01, 4e-3);
        D(steel, 0.599, 0.758, 0.061, 0.092, 11e-4, 17e-4, 45e-5);
        D(doorSkin, -0.043, 0.634, 0.064, 0.576, 0.051, 0.081, 0.017);
        D(rubber, -0.04, 0.609, 0.056, 0.568, 9e-3, 0.057, 4e-3);
        D(rubber, 0.507, 0.773, 0.046, 0.078, 0.043, 9e-3, 4e-3, 0.046);
        D(doorSkin, 0.505, 0.773, 0.05, 0.066, 0.038, 9e-3, 4e-3, 0.046);
        const layout = [
          [0.144, 0.631, 0.078, 0.019, 0.02],
          [0.204, 0.635, 0.083, 0.022, 0.02],
          [0.236, 0.641, 0.087, 0.021, 0.019],
          [0.265, 0.651, 0.093, 0.017, 0.017],
          [0.313, 0.677, 0.102, 0.014, 0.015],
          [0.392, 0.721, 0.107, 0.0132, 0.0142],
          [0.449, 0.754, 0.101, 0.014, 0.0148],
          [0.476, 0.767, 0.091, 0.015, 0.0155],
          [0.494, 0.772, 0.073, 0.0156, 0.017],
          [0.504, 0.773, 0.049, 0.0167, 0.023],
          [0.509, 0.773, 0.032, 0.0167, 0.024]
        ];
        const rail = new T.CatmullRomCurve3(layout.map((a) => V(...a.slice(0, 3))));
        const sections = 76, K = 24, points = [], indices = [], seam = [];
        const rounded = (x) => Math.sign(x) * pow(abs(x), 0.704);
        for (let i = 0; i <= sections; i++) {
          const u2 = i / sections, f = u2 * (layout.length - 1), j = min(layout.length - 2, Math.floor(f));
          const p = rail.getPoint(u2), t = rail.getTangent(u2);
          const up = V(-t.y, t.x, 0).normalize(), out = t.clone().cross(up).normalize();
          const h2 = mix(layout[j][3], layout[j + 1][3], f - j);
          const width = mix(layout[j][4], layout[j + 1][4], f - j);
          for (let l = 0; l < K; l++) {
            const a = 2 * PI * l / K;
            const q = p.clone().addScaledVector(up, h2 * rounded(cos(a))).addScaledVector(out, width * rounded(sin(a)));
            points.push(-k * q.x, q.y, q.z);
            if (l === 8) seam.push([-k * q.x, q.y, q.z]);
            if (i < sections) {
              const m = i * K + l, n = i * K + (l + 1) % K;
              if (k < 0) indices.push(m, n, m + K, m + K, n, n + K);
              else indices.push(m, m + K, n, m + K, n + K, n);
            }
          }
        }
        const hg = new T.BufferGeometry();
        hg.setAttribute("position", new T.Float32BufferAttribute(points, 3));
        hg.setIndex(indices);
        hg.computeVertexNormals();
        piece(door, hg, doorPull).name = "Tapered door pull";
        line3(door, seam, 68e-5, rubber, 64, 5);
        if (k < 0) {
          const drops = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0), mat(2631977, 0.27, 5e-3), 39);
          const marker = new T.Object3D();
          let seed = 22157;
          const noise = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
          for (let j = 0; j < drops.count; j++) {
            const f = noise(), rad = 55e-5 + 123e-5 * pow(f, 2);
            const u2 = (j < 13 ? 0.125 : j < 30 ? 0.17 : 0.209) + 0.035 * (noise() - 0.5);
            marker.position.set(u2, 0.6595 + rad * 0.16, 0.055 + noise() * 0.021);
            marker.scale.set(rad, rad * (0.39 + noise() * 0.48), rad * (0.71 + 0.72 * noise()));
            marker.rotation.set(noise() * 0.4, noise() * PI, 0.38 * noise());
            marker.updateMatrix();
            drops.setMatrixAt(j, marker.matrix);
          }
          door.add(drops);
        }
        D(soft, 0.919, 0.669, 0.048, 0.327, 0.4, 0.073, 0.012);
        D(rubber, 0.953, 0.884, 0.023, 0.255, 0.029, 0.045, 9e-3);
        const railX = xs - k * 0.041;
        box(c, black, railX, 1.359, 0.039, 0.114, 0.103, 1.313, 0.023, -0.014);
        box(c, cloth, xs - k * 0.076, 1.338, 0.042, 0.098, 0.084, 1.328, 0.027, -0.012);
        box(c, rubber, xs - k * 0.05, 1.345, -0.595, 0.102, 0.079, 0.184, 0.023, -0.163);
        box(c, cloth, xs - k * 0.094, 1.341, -0.598, 0.117, 0.07, 0.185, 0.022, -0.16);
        const ptop = [xs - k * 0.076, 1.284, -0.639], pbot = [xs - k * 0.015, 0.901, -1.082];
        const edge = [[xs - k * 0.028, 1.313, 0.69], [xs - k * 0.043, 1.313, -0.365], [xs - k * 0.06, 1.302, -0.549], ptop, [xs - k * 0.056, 1.207, -0.776], [xs - k * 0.017, 0.966, -1.044], pbot];
        line3(c, edge, 0.0355, soft, 56, 20);
        line3(c, edge.map(([x, y, z]) => [x + k * 0.011, y - 0.029, z + 0.02]), 0.012, rubber, 56, 10);
        line3(c, edge.map(([x, y, z]) => [x + k * 0.021, y - 0.035, z + 0.031]), 5e-3, trim, 56, 8);
        const reveal = edge.map(([x, y, z]) => [x - k * 0.022, y + 0.023, z - 0.023]);
        reveal.push([xs - k * 0.037, 0.898, -1.099]);
        line3(c, reveal, 0.011, rubber, 64, 8);
        D(trim, -0.31, 1.12, -0.014, 0.083, 0.466, 0.069, 0.018);
        line3(c, edge.map(([x, y, z]) => [x + k * 0.011, y - 0.012, z + 0.013]), 0.027, soft, 56, 12);
        box(c, rubber, xs - k * 0.036, 0.8975, -1.066, 0.086, 0.045, 0.083, 0.015, -0.055, 0, k * 0.115).name = "A-pillar foot seal";
      }
      const driverSeat = group(c);
      for (let x of [0, 0.686]) {
        const seat = x === 0 ? driverSeat : c;
        box(seat, cushion, x, 0.421, 0.032, 0.501, 0.136, 0.577, 0.071);
        box(seat, cushion, x, 0.743, 0.26, 0.51, 0.63, 0.162, 0.065, 0.21);
        for (let k of [-1, 1]) {
          box(seat, vinyl, x + 0.192 * k, 0.473, 0.029, 0.107, 0.139, 0.546, 0.046);
          box(seat, cushion, x + 0.188 * k, 0.771, 0.19, 0.118, 0.549, 0.161, 0.051, 0.23);
        }
        for (let j = 0; j < 7; j++) box(seat, soft, x, 0.482, -0.224 + j * 0.057, 0.284, 0.042, 0.057, 0.016);
      }
      box(c, black, 0.326, 1.396, 0.146, 1.682, 0.072, 1.792, 0.024, -0.016);
      box(c, cloth, 0.326, 1.382, 0.18, 1.609, 0.124, 1.808, 0.038, -0.014);
      fitHeader(c, cloth, trim, rubber, black);
      for (let x of [-0.072, 0.769]) box(c, soft, x, 1.308, -0.465, 0.566, 0.045, 0.291, 0.021, 0.11);
      box(c, plastic, 0.344, 1.328, -0.489, 0.257, 0.069, 0.187, 0.016, -0.18);
      box(c, black, 0.344, 1.295, -0.449, 0.15, 0.011, 0.071, 4e-3, -0.18);
      for (let j = 0; j < 4; j++) box(c, trim, 0.293 + j * 0.036, 1.288, -0.451, 0.032, 0.014, 0.061, 3e-3, -0.18);
      box(c, rubber, 0.33, 0.275, -0.348, 1.63, 0.127, 1.466);
      box(c, soft, 0.32, 0.58, 0.681, 1.56, 0.505, 0.168, 0.03);
      for (const side of [-0.365, 1.05]) box(c, cloth, side, 1.064, 0.697, 0.16, 0.51, 0.19, 0.026, 0.13);
      box(c, soft, 0.32, 0.857, 0.635, 1.56, 0.07, 0.29, 0.031);
      const mirrorTarget = trackRT(new T.WebGLRenderTarget(640, 208, { type: rtType }));
      const back = new T.PerspectiveCamera(43, 640 / 208, 0.15, 75);
      const mirror = group(c, 0.326, 1.237, -0.638);
      const normal = V(driverAxisX, 1.083, 0.14).sub(mirror.position).normalize().add(V(0, -0.08, 1).normalize()).normalize();
      mirror.rotation.set(-Math.asin(normal.y), Math.atan2(normal.x, normal.z), 0, "YXZ");
      const cabinOutline = mirrorOutline(0);
      mirrorMould(mirror, rubber, "Rear mirror \u2022 tapered back", cabinOutline, [
        [-20, 77, 18],
        [-18, 109, 23],
        [-13, 129, 28],
        [-8, 136, 31],
        [-2, 139, 33],
        [6, 139.8, 33.7],
        [10, 139.6, 33.5],
        [12, 138.9, 33],
        [13, 137.6, 32.2],
        [13.5, 135.2, 30],
        [13.2, 133, 27.6],
        [11.3, 132.7, 27.3]
      ], true);
      mirrorMould(mirror, trim, "Rear mirror \u2022 glass retaining bead", cabinOutline, [
        [11, 137.7, 31.7],
        [13.35, 137.4, 31.5],
        [14, 136.8, 31.2],
        [14.2, 134, 28.5],
        [13.65, 133, 27.65],
        [11.65, 132.5, 27.4]
      ]);
      const rearMat = new T.MeshBasicMaterial({ map: mirrorTarget.texture, color: 12303806 });
      mirrorFace(mirror, rearMat, cabinOutline, 0.012, 0);
      const socket = group(c, glassCentre, 0.943, -1.077);
      socket.rotation.x = paneTilt;
      barrel(socket, black, 0, 0.529, paneZ + 3e-3, 0.023, 7e-3);
      barrel(socket, trim, 0, 0.529, paneZ + 0.01, 0.019, 0.013);
      const base = V(0, 0.529, paneZ + 0.016).applyQuaternion(socket.quaternion).add(socket.position);
      const tip = V(0, 5e-3, -0.023).applyQuaternion(mirror.quaternion).add(mirror.position);
      const stem = line3(c, [base.toArray(), [0.326, 1.303, -0.691], [0.326, 1.284, -0.669], tip.toArray()], 0.0115, trim, 20, 14);
      stem.name = "Interior mirror \u2022 stalk";
      piece(mirror, new T.SphereGeometry(0.016, 20, 12), rubber, 0, 5e-3, -0.023);
      box(mirror, black, 0, -0.033, -3e-3, 0.024, 9e-3, 0.017, 3e-3);
      box(mirror, trim, 0, -0.039, 1e-3, 0.03, 0.011, 0.016, 3e-3, -0.31);
      for (let i = -3; i <= 3; i++) box(mirror, rubber, 36e-4 * i, -0.04, 86e-4, 12e-4, 6e-3, 16e-4, 5e-4, -0.31);
      const doorPivots = [];
      for (const k of [-1, 1]) {
        const doorX = k < 0 ? -0.491 : 1.142;
        const pivot = group(c, doorX, 0.992, -0.984);
        pivot.name = k < 0 ? "Left mirror pillar pivot" : "Right mirror pillar pivot";
        const assembly = group(pivot, -doorX, -0.992, 0.984);
        doorPivots.push({ pivot, k, home: pivot.position.clone() });
        const m = group(assembly, doorX + k * 0.141, 1.012, -0.908);
        m.rotation.set(-0.019, k < 0 ? 0.224 : -0.339, -k * 0.016, "YXZ");
        mirrorFoot(c, assembly, k, black, rubber, trim);
        const contour2 = mirrorOutline(k);
        mirrorMould(m, trim, "Door mirror \u2022 moulded cap", contour2, [
          [-52, 39, 26, -18 * k, 1],
          [-48, 66, 40, -14 * k, 1],
          [-40, 84, 48, -10 * k, 1],
          [-25, 98, 55, -5 * k],
          [-7, 105, 58.8, -1.8 * k],
          [10, 108, 60.2],
          [21, 108.5, 60.6],
          [28, 108.2, 60.2],
          [31, 107.8, 59.7],
          [32, 106.4, 58.5]
        ], true);
        mirrorMould(m, rubber, "Door mirror \u2022 rolled surround", contour2, [
          [30, 107.2, 59.2],
          [31, 108.1, 60.1],
          [34, 108, 60.1],
          [42, 107.1, 59.6],
          [47, 106, 58.7],
          [50, 104.1, 56.9],
          [51.8, 101, 54],
          [52.1, 98.8, 51],
          [51.4, 97.3, 49.5],
          [48, 96, 48.1],
          [39, 95.4, 47.2],
          [34, 94, 46]
        ]);
        mirrorMould(m, black, "Door mirror \u2022 recessed seal", contour2, [
          [34, 95, 47.2],
          [47.6, 95.85, 47.6],
          [49.1, 94.5, 46],
          [49.55, 93.2, 44.6],
          [49.3, 92.4, 44.15],
          [46, 91.8, 43.7]
        ]);
        const panel = mirrorFace(m, new T.MeshBasicMaterial({ map: mirrorTarget.texture, color: 10468049 }), contour2, 0.0486, k);
        addMirrorWeather(T, m, panel, k, finish, lightUniforms);
      }
      const glassBase = group(c, 0, 0.943, -1.077);
      glassBase.rotation.x = paneTilt;
      const wipers = fitWipers(glassBase, box, barrel, black, trim, rubber, steel);
      const swing = hangFir(T, mirror, finish);
      const makeSun = (size) => {
        let a = new T.DirectionalLight(16777215, 1);
        a.castShadow = true;
        a.userData.fullShadowSize = size;
        const edge = detail.compactShadows ? 640 : size;
        a.shadow.mapSize.set(edge, edge);
        Object.assign(a.shadow.camera, { left: -1.32, right: 1.32, bottom: -1.25, top: 1.25, near: 0.1, far: 16 });
        a.shadow.normalBias = 15e-4;
        a.shadow.bias = -15e-5;
        a.shadow.radius = 2;
        a.target.position.set(0.13, 0.852, -0.52);
        room.add(a, a.target);
        return a;
      };
      const lampsInside = [makeSun(1024), makeSun(1024)];
      if (!endless) lampsInside.push(makeSun(768));
      const weakMaps = lampsInside.map(() => ({ valid: false, source: new T.Vector4(), key: new T.Vector4(), position: V() }));
      function refreshWeak(i, L, lp, key, state, phase) {
        const saved = weakMaps[i], age = state.t - saved.time;
        const behind = lp.z + state.s > 0;
        const weight = 1 - T.MathUtils.smoothstep(L.intensity, 0.015, behind ? 0.102 : 0.47);
        const limit = weight / 13;
        if (saved.valid && saved.lamp === lp && saved.source.equals(lp) && saved.nearest === key && saved.key.equals(key) && age > 0 && age < limit && state.t > saved.last && Math.abs(state.x - saved.x) < 1.9 && Math.abs(state.s - saved.s) < 1.9 && L.position.distanceToSquared(saved.position) < 0.035 && Math.abs(rim.rotation.z - saved.rim) < 0.085 && Math.abs(phase - saved.phase) < 0.048 && !state.crashAge && !state.polePower && state.shift < 0 && state.hbReach < 0.02) {
          saved.last = state.t;
          return false;
        }
        saved.valid = true;
        saved.lamp = lp;
        saved.nearest = key;
        saved.source.copy(lp);
        saved.key.copy(key);
        saved.position.copy(L.position);
        saved.last = saved.time = state.t;
        saved.x = state.x;
        saved.s = state.s;
        saved.rim = rim.rotation.z;
        saved.phase = phase;
        return true;
      }
      skipDarkCabinLights(T, c);
      const warm = new T.Color(16756581), cold = new T.Color(16185599);
      c.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = !o.userData.reflect && !o.material.transparent;
          o.receiveShadow = true;
        }
      });
      const gateX = (g2) => g2 === 1 || g2 === 2 ? -0.028 : g2 === 5 || g2 === -1 ? 0.028 : 0;
      const gateZ = (g2) => g2 === 0 ? 0 : g2 === 1 || g2 === 3 || g2 === 5 ? -0.023 : 0.023;
      const backAim = new T.Quaternion().setFromEuler(new T.Euler(-0.112, PI, 0, "YXZ"));
      const shellQ = new T.Quaternion(), toLocal = new T.Quaternion(), shellAxes = new T.Euler(), tmpLocal = V();
      const mirrorArm = V(0.35, 1.186, -0.663).sub(cockpitMassCentre);
      function poseDriver(state) {
        driverSeat.position.set(driverAxisX, 0.01 * driverCamera.y, -0.01 * driverCamera.forward);
        const { t, s, x, angle, sorted, body, gear, shift: progress } = state;
        const from = progress >= 0 ? state.fromGear ?? gear : gear, to = progress >= 0 ? state.nextGear ?? gear : gear;
        const smooth = T.MathUtils.smoothstep;
        const dx = mix(gateX(from), gateX(to), smooth(progress, 0.446, 0.554));
        const dz = gateZ(from) * (1 - smooth(progress, 0.33, 0.447)) + gateZ(to) * smooth(progress, 0.553, 0.67);
        shift.position.set(0.32 + dx, 0.662 - (dx * dx + dz * dz) / 0.3, -0.385 + dz);
        shift.rotation.set(Math.atan2(dz, 0.15), 0, -Math.atan2(dx, 0.15));
        const raised = state.hbLift;
        parkLever.rotation.x = 0.229 + 0.623 * raised;
        parkButton.position.z = -0.319 + 6e-3 * state.hbReach;
        parkTarget.set(0, 1e-3, -0.251).applyQuaternion(parkLever.quaternion).add(parkMount.position);
        rim.rotation.z = rimFromGrip(angle);
        moveHands(progress, angle, hub, shift.position, state, parkTarget, parkLever.rotation.x);
      }
      cushion.userData.noMerge = true;
      doorSkin.userData.noMerge = true;
      cabinStyleCtrl = createCabinStyleController(T, {
        vinyl,
        cushion,
        doorSkin,
        soft,
        trim,
        silver,
        dashAccentMesh,
        wheelRoot: rim,
        clusterRoom: dials
      });
      cabinStyleCtrl.apply(activeVehicle);
      const excludeMerge = [driverSeat, rim, ...moveHands.parts, parkLever, parkButton, shift, ...wipers, ...doorPivots.map((d) => d.pivot), mirror, dials, stack, glassBase];
      mergeStaticCabinMeshes(T, c, excludeMerge);
      const setDepthBatches = buildCabinDepthBatches(c, lampsInside);
      function updateCar2(state, rear) {
        if (setDepthBatches) setDepthBatches(rear !== "full");
        const { t, s, x, sorted, body } = state;
        poseDriver(state);
        swing();
        instrumentUpdate(t, state.speed * 3.6, state.rpm);
        const phase = bladePhase(t);
        for (let i = 0; i < 2; i++) wipers[i].rotation.z = bladeRest + sweepAngle[i] * phase;
        shellQ.setFromEuler(shellAxes.set(state.roadPitch + state.bodyPitch, -body, state.roadRoll + state.bodyRoll, "YXZ"));
        toLocal.copy(shellQ).invert();
        for (let i = 0; i < lampsInside.length; i++) {
          const L = lampsInside[i], lp = sorted[i];
          const edge = detail.compactShadows ? 640 : L.userData.fullShadowSize;
          if (L.shadow.mapSize.x !== edge) {
            L.shadow.mapSize.set(edge, edge);
            L.shadow.map?.dispose();
            L.shadow.map = null;
            L.shadow.needsUpdate = true;
          }
          const throttle = i > 0 && detail.weakShadow && rear !== "full" && L.shadow.map && !L.shadow.needsUpdate;
          if (!throttle || lp.w < 0) weakMaps[i].valid = false;
          if (lp.w < 0) {
            L.intensity = 0;
            L.shadow.autoUpdate = !L.shadow.map;
            continue;
          }
          tmpLocal.set(lp.x - x, lp.y - 1 - state.roadY, lp.z + s).applyQuaternion(toLocal);
          const d = tmpLocal.length();
          L.position.copy(tmpLocal.normalize().multiplyScalar(5)).add(L.target.position);
          L.color.copy(lp.w >= 3 ? lanternColors[lp.w - 3] : lp.w === 2 ? roseLampColor : lp.w ? warm : cold);
          L.intensity = 312 / (d * d + 6) * (1 - T.MathUtils.smoothstep(d, 23, 37));
          if (detail.mobileDrive) L.intensity *= 1 - T.MathUtils.smoothstep(d, 28, 32);
          L.shadow.autoUpdate = L.intensity > 0 || !L.shadow.map;
          if (throttle) {
            if (L.intensity > 0 && L.intensity < lampsInside[0].intensity)
              L.shadow.autoUpdate = refreshWeak(i, L, lp, sorted[0], state, phase);
            else weakMaps[i].valid = false;
          }
        }
        if (rear) {
          back.quaternion.multiplyQuaternions(shellQ, backAim);
          back.position.copy(mirrorArm).applyQuaternion(shellQ);
          back.position.x += x;
          back.position.y += cockpitMassCentre.y + 0.217 + state.ht + state.roadY;
          back.position.z -= s;
          const fog = lightUniforms.fogLimit.value, samples = lightUniforms.fogSamples.value;
          const compact = rear !== "full" && detail.mirror;
          const far = compact ? 46 : 75;
          if (back.far !== far) {
            back.far = far;
            back.updateProjectionMatrix();
          }
          mirrorTarget.setSize(compact ? 320 : 640, compact ? 104 : 208);
          try {
            lightUniforms.fogLimit.value = compact ? 42 : 70;
            lightUniforms.fogSamples.value = compact ? 1 : samples;
            updRoad(t, s, back);
            cacheFog(back);
            renderer.setRenderTarget(mirrorTarget);
            if (rear === "full") renderer.render(world, back);
            else updForest.renderRear(renderer, back, compact);
          } finally {
            lightUniforms.fogLimit.value = fog;
            lightUniforms.fogSamples.value = samples;
          }
        }
      }
      updateCar2.pose = poseDriver;
      updateCar2.setMirrors = (cm, percent) => {
        const rise = cm * 0.01;
        for (const { pivot, k, home } of doorPivots) {
          pivot.position.set(home.x - k * (0.039 / 0.241) * rise, home.y + rise, home.z + 0.268 / 0.241 * rise);
          pivot.scale.setScalar(percent * 0.01);
        }
      };
      updateCar2.movingParts = [rim, ...moveHands.parts, parkLever, shift];
      updateCar2.step = swing.step;
      updateCar2.reset = () => {
        for (const entry of weakMaps) entry.valid = false;
        swing.reset();
      };
      updateCar2.checkpoint = swing.checkpoint;
      return updateCar2;
    }
    function buildCabinDepthBatches(root, lights) {
      const layer = 28, limit = 48, sources = [], bucket = /* @__PURE__ */ new Map();
      root.updateWorldMatrix(true, true);
      root.traverseVisible((o) => {
        if (!o.isMesh || !o.castShadow || o.isSkinnedMesh || o.isInstancedMesh || o.isBatchedMesh || o.morphTargetInfluences || o.customDepthMaterial || o.layers.mask !== 1) return;
        const g = o.geometry, m = o.material, p = g.attributes.position;
        if (!m || Array.isArray(m) || !m.visible || m.wireframe || m.alphaTest || m.alphaToCoverage || m.displacementMap || m.transparent || m.clippingPlanes || m.shadowSide != null || !p || !(p.array instanceof Float32Array) || p.itemSize !== 3 || p.normalized || p.isInterleavedBufferAttribute || p.usage !== T.StaticDrawUsage || p.count > 4096 || g.drawRange.start || isFinite(g.drawRange.count) || o.matrixWorld.determinant() <= 0) return;
        if (!bucket.has(m.side)) bucket.set(m.side, []);
        bucket.get(m.side).push(o);
      });
      const group2 = new T.Group(), used = new Int16Array(8192), remap = new Uint32Array(4096);
      group2.name = "Cabin depth batches";
      group2.visible = false;
      for (const [side, list] of bucket) {
        for (let j = 0; j < list.length; j += limit) {
          const parts = list.slice(j, j + limit);
          if (parts.length < 3) continue;
          let vertices = 0, count = 0;
          for (const { geometry: g } of parts) {
            vertices += g.attributes.position.count;
            count += g.index ? g.index.count : g.attributes.position.count;
          }
          const xyz = new Float32Array(3 * vertices), part = new Uint8Array(vertices);
          const ids = vertices > 65535 ? new Uint32Array(count) : new Uint16Array(count);
          let base = 0, n = 0;
          for (let k = 0; k < parts.length; k++) {
            const g = parts[k].geometry, p = g.attributes.position, idx = g.index;
            const bits = new Uint32Array(p.array.buffer, p.array.byteOffset, p.array.length);
            used.fill(-1);
            for (let v = 0; v < p.count; v++) {
              const i = 3 * v, x = bits[i], y = bits[i + 1], z = bits[i + 2];
              let hash = Math.imul(x, 131) ^ Math.imul(y, 65521) ^ Math.imul(z, 2654435761);
              hash = (hash ^ hash >>> 16) & used.length - 1;
              let prev;
              while ((prev = used[hash]) >= 0) {
                const a = 3 * prev;
                if (bits[a] === x && bits[a + 1] === y && bits[a + 2] === z) break;
                hash = hash + 1 & used.length - 1;
              }
              if (prev < 0) {
                used[hash] = v;
                xyz[3 * base] = p.array[i];
                xyz[3 * base + 1] = p.array[i + 1];
                xyz[3 * base + 2] = p.array[i + 2];
                part[base] = k;
                remap[v] = base++;
              } else remap[v] = remap[prev];
            }
            if (idx) for (let q = 0; q < idx.count; q++) ids[n++] = remap[idx.array[q]];
            else for (let q = 0; q < p.count; q++) ids[n++] = remap[q];
          }
          const geometry = new T.BufferGeometry();
          geometry.setAttribute("position", new T.BufferAttribute(xyz.slice(0, 3 * base), 3));
          geometry.setAttribute("cabinPart", new T.BufferAttribute(part.slice(0, base), 1));
          geometry.setIndex(new T.BufferAttribute(base < 65536 && ids.BYTES_PER_ELEMENT === 4 ? new Uint16Array(ids) : ids, 1));
          const matrices = new Float32Array(16 * limit), mv = new T.Matrix4();
          const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ side }));
          mesh.castShadow = true;
          mesh.layers.set(layer);
          mesh.frustumCulled = false;
          mesh.customDepthMaterial = new T.ShaderMaterial({
            uniforms: { partView: { value: matrices } },
            vertexShader: `
         attribute float cabinPart;
         uniform mat4 partView[${limit}];
         void main(){
           vec4 mvPosition=partView[int(cabinPart)]*vec4(position,1.);
           gl_Position=projectionMatrix*mvPosition;
         }`,
            fragmentShader: "void main(){gl_FragColor=vec4(1.);}"
          });
          mesh.onBeforeShadow = (_renderer, _object, _camera2, shadowCamera) => {
            for (let p = 0; p < parts.length; p++) {
              mv.multiplyMatrices(shadowCamera.matrixWorldInverse, parts[p].matrixWorld);
              mv.toArray(matrices, p * 16);
            }
          };
          group2.add(mesh);
          sources.push(...parts);
        }
      }
      room.add(group2);
      for (const light of lights) light.shadow.camera.layers.enable(layer);
      return (enabled) => {
        if (group2.visible === enabled) return;
        for (const source of sources) source.castShadow = !enabled;
        group2.visible = enabled;
      };
    }
    function skyDome() {
      const sky = piece(world, new T.SphereGeometry(114, 52, 24), new T.ShaderMaterial({
        uniforms: { ...lightUniforms },
        side: T.BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 cloud;void main(){ cloud=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);gl_Position.z=gl_Position.w;}`,
        fragmentShader: WORLD_LIGHT + `
  varying vec3 cloud;
  float skyHash(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float skyNoise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(skyHash(i),skyHash(i+vec2(1.,0.)),f.x),
               mix(skyHash(i+vec2(0.,1.)),skyHash(i+vec2(1.,1.)),f.x),f.y);
  }
  void main(){
   vec3 d=normalize(cloud);
   vec3 skyCol=winterFog(vec3(0.),cameraPosition+d*(fogLimit>100.?${112 + forwardLampExtra}.:112.));
   float above=smoothstep(-0.02,0.16,d.y);
   if(above>0.001){
     // Arctic dusk warm amber-rose twilight horizon ahead fading into violet zenith
     if(weatherDusk>0.001){
       float xzLen=max(1e-3,length(d.xz));
       float ahead=pow(max(1e-4,dot(d.xz/xzLen,normalize(vec2(0.08,-1.)))),1.6);
       float band=exp(-max(0.,d.y)*7.5);
       float midBand=exp(-max(0.,d.y)*3.2);
       vec3 horizonTint=mix(vec3(0.09,0.04,0.085),vec3(0.28,0.115,0.075),ahead);
       vec3 midTint=vec3(0.075,0.045,0.105);
       skyCol+=(horizonTint*band+midTint*midBand*0.55)*weatherDusk*above*(1.-0.35*weatherClouds);
     }
     // Cloud deck (swirling blizzard storm or heavy wet thaw overcast)
     float cloudMask=0.;
     if(weatherClouds>0.01){
       vec2 cuv=d.xz/(max(0.11,d.y)+0.16);
       float spd=mix(0.025,0.16,weatherClouds);
       float n1=skyNoise(cuv*1.7+vec2(skyTime*spd,-skyTime*spd*0.35));
       float n2=skyNoise(cuv*3.9+vec2(skyTime*spd*1.45,skyTime*spd*0.52));
       cloudMask=smoothstep(0.18,0.82,n1*0.68+n2*0.32)*weatherClouds*smoothstep(0.0,0.22,d.y);
       vec3 cCol=mix(vec3(0.045,0.054,0.068),vec3(0.11,0.125,0.148),n2)*above;
       if(weatherDusk>0.01) cCol+=vec3(0.07,0.032,0.038)*weatherDusk*exp(-d.y*4.5);
       skyCol=mix(skyCol,skyCol+cCol*0.68,cloudMask);
     }
     float openSky=above*(1.-0.88*cloudMask);
     // Subtle twinkling stars in clear night & moonlit skies
     if(weatherStars>0.01 && openSky>0.02){
       vec2 suv=(d.xz/(max(0.08,d.y)+0.22))*62.;
       vec2 cell=floor(suv);
       float r=skyHash(cell);
       if(r>0.968){
         vec2 off=fract(suv)-0.5-0.36*(vec2(skyHash(cell+11.),skyHash(cell+29.))-0.5);
         float dist=length(off);
         float tw=0.65+0.35*sin(skyTime*(1.4+3.*fract(r*37.))+r*91.);
         float star=smoothstep(0.18,0.02,dist)*tw*openSky*weatherStars*smoothstep(0.04,0.28,d.y);
         skyCol+=mix(vec3(0.76,0.85,1.),vec3(1.,0.92,0.80),fract(r*13.))*star*0.55;
       }
     }
     // Arctic aurora curtains (emerald-teal drifting overhead)
     if(weatherAurora>0.01 && openSky>0.02){
       vec2 auv=d.xz/(max(0.12,d.y)+0.26);
       float wave=sin(auv.x*1.65+skyTime*0.18+sin(auv.y*1.2-skyTime*0.11)*1.4);
       float curtain=exp(-pow(auv.y+0.55-0.42*wave,2.)*3.6);
       float rays=0.55+0.45*skyNoise(vec2(auv.x*4.2+skyTime*0.09,auv.y*0.8));
       float vert=smoothstep(0.06,0.26,d.y)*(1.-smoothstep(0.55,0.92,d.y));
       vec3 aCol=mix(vec3(0.035,0.26,0.19),vec3(0.08,0.11,0.26),smoothstep(0.24,0.68,d.y));
       skyCol+=aCol*curtain*rays*vert*openSky*weatherAurora*0.62;
     }
     // Moon disc & ice halo corona
     if(weatherMoon>0.01){
       vec3 moonDir=normalize(vec3(0.32,0.255,-0.91));
       float mdot=clamp(dot(d,moonDir),0.,0.99999);
       float halo=pow(max(1e-4,mdot),14.)*0.14+pow(max(1e-4,mdot),160.)*0.32;
       float ring=exp(-pow((acos(mdot)-0.165)/0.028,2.))*0.048;
       float disc=smoothstep(0.99855,0.99905,mdot);
       float maria=0.84+0.16*skyNoise(d.xy*70.+vec2(3.1,1.7));
       vec3 mTint=vec3(0.72,0.84,1.0);
       skyCol+=mTint*(halo+ring)*(1.-0.72*cloudMask)*above*weatherMoon;
       skyCol+=mTint*1.25*maria*disc*(1.-0.85*cloudMask)*weatherMoon;
     }
   }
   gl_FragColor=vec4(skyCol,1.);
  }`
      }));
      sky.frustumCulled = false;
      sky.renderOrder = 10;
    }
    skyDome();
    const paneLightGLSL = phoneLayout ? "" : `
uniform vec4 wetSource[3];
uniform vec4 wetSpectrum[3];
vec3 wetLight(vec3 point,vec3 ray,vec2 slope,vec3 fine,vec4 moist,float trace,float frost){
  float edge=min(1.,length(slope)*2.65);
  float liquid=min(1.,moist.g+.58*moist.b+edge);
  float bead=min(1.,liquid+fine.z);
  float veil=.085*frost+.086*moist.a+.06*trace;
  if(bead+veil<.001)return vec3(0.);
  const vec3 upPane=vec3(0.,${cos(paneTilt)},${sin(paneTilt)});
  const vec3 normal=vec3(0.,${sin(paneTilt)},-${cos(paneTilt)});
  // Slope is the gradient of the wet height map. Each meniscus bends
  // a slightly different ray. Small fixed beads carry their own gradients.
  vec2 deflect=slope*(1.55-.71*moist.b)+fine.xy*(1.-liquid)*.76;
  vec3 bent=normalize(ray+vec3(deflect.x,0.,0.)+upPane*deflect.y);
  vec3 shine=vec3(0.);
  for(int j=0;j<3;j++){
    if(wetSource[j].w<=0.)continue;
    vec3 toLamp=wetSource[j].xyz-point;
    vec3 L=toLamp*inversesqrt(max(.01,dot(toLamp,toLamp)));
    float incidence=smoothstep(.035,.65,dot(normal,L));
    float front=clamp(dot(ray,L),0.,1.);
    float wing=front*front;
    float align=max(0.,1.-dot(bent,L));
    float spot=1./(1.+126.*align);
    float off=max(0.,1.-front);
    float spread=1./(1.+8.*off);
    // The unresolved beads still have a bright crescent facing the lamp.
    vec2 side=vec2(L.x-ray.x,dot(upPane,L-ray));
    float arc=clamp(.5+dot(fine.xy,side)*inversesqrt(.005+dot(side,side)),0.,1.);
    float fleck=fine.z*(1.-liquid)*(.36+.87*arc*arc)*spread;
    float glint=fleck+bead*(.025*wing+.125*spread+1.25*spot*spot+.32*edge*spot);
    shine+=wetSpectrum[j].rgb*wetSource[j].w*(incidence*wing)*(glint+veil*spread);
  }
  return shine;
}
`;
    function paneLights() {
      const wetSource = Array.from({ length: 3 }, () => new T.Vector4(0, 0, 0, 0));
      const wetSpectrum = Array.from({ length: 3 }, () => new T.Vector4());
      u.wetSource = { value: wetSource };
      u.wetSpectrum = { value: wetSpectrum };
      const local = V(), toCabin = new T.Matrix4();
      return (st) => {
        toCabin.multiplyMatrices(cam.matrixWorld, wc.matrixWorldInverse);
        for (let j = 0; j < 3; j++) {
          const lamp = st.sorted[j], slot = wetSource[j];
          slot.w = 0;
          wetSpectrum[j].w = 0;
          if (!lamp || lamp.w < 0 || lamp.disabled || abs(lamp.z + st.s) > 44) continue;
          local.set(lamp.x, lamp.y + 0.055, lamp.z);
          lanternOpticalCentre(local).applyMatrix4(toCabin);
          const d2 = (local.x - 0.33) ** 2 + (local.y - 1.12) ** 2 + (local.z + 0.91) ** 2;
          if (d2 >= 1600) continue;
          const c = lampEmitter(lamp.w).uniforms.radiance.value;
          const peak = max(1e-3, c.r, c.g, c.b);
          const d = sqrt(d2), air = exp(-d * (0.014 + 5e-3 * lightUniforms.skyGlow.value + 53e-6 * d));
          const near = 1 - smoothEdge(24, 40, d);
          wetSpectrum[j].set((c.r / peak) ** 1.26, (c.g / peak) ** 1.26, (c.b / peak) ** 1.26, near);
          const brightness = min(1.95, sqrt(peak / 9));
          slot.set(local.x, local.y, local.z, brightness * air * near * 285 / (d2 + 95));
        }
      };
    }
    function makeMeter() {
      const illuminatePane = phoneLayout ? null : paneLights();
      const meterDown = trackRT(new T.WebGLRenderTarget(Math.max(16, Math.ceil(w / 8)), Math.max(9, Math.ceil(h / 8)), {
        type: rtType,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter
      }));
      const downScene = new T.Scene();
      const downMat = new T.ShaderMaterial({
        uniforms: {
          readRows: u.readRows,
          tex: u.tex,
          inside: u.inside,
          peek: u.peek
        },
        depthTest: false,
        depthWrite: false,
        vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }",
        fragmentShader: `
          uniform sampler2D tex, inside;
          uniform vec4 readRows;
          uniform float peek;
          varying vec2 vUv;
          vec2 readUV(vec2 p){ return vec2(p.x, p.y * readRows.x + readRows.y); }
          void main() {
            vec2 at = readUV(vUv);
            if (at.y < 0. || at.y > 1.) { gl_FragColor = vec4(0.); return; }
            vec4 tap = texture2D(tex, at);
            float open = 1. - texture2D(inside, at).a * (1. - peek);
            float mask = max(0., 1. - tap.a) * open;
            gl_FragColor = vec4(max(tap.rgb, vec3(0.)) * mask, mask);
          }`
      });
      piece(downScene, new T.PlaneGeometry(2, 2), downMat);
      const meter = new T.Scene(), target = trackRT(new T.WebGLRenderTarget(6, 1, {
        type: rtType,
        depthBuffer: false,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter
      }));
      u.lightMeter = { value: target.texture };
      const diffuser = Array.from({ length: 6 }, () => new T.Vector4());
      const material = new T.ShaderMaterial({
        uniforms: {
          readRows: u.readRows,
          diffuser: { value: diffuser },
          tex: u.tex,
          meterTex: { value: meterDown.texture },
          inside: u.inside,
          peek: u.peek,
          glows: u.glows,
          localBeam: u.localBeam,
          eyePos: u.eyePos,
          sweepLeft: u.sweepLeft,
          sweepRight: u.sweepRight,
          sweepBoxL: u.sweepBoxL,
          sweepBoxR: u.sweepBoxR,
          sweepExposure: u.sweepExposure,
          sweepProjection: u.sweepProjection
        },
        depthTest: false,
        depthWrite: false,
        vertexShader: `
    void main(){gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `
    uniform sampler2D tex,meterTex,inside;
uniform vec4 readRows;
vec2 readUV(vec2 p){return vec2(p.x,p.y*readRows.x+readRows.y);}
vec4 sceneRead(sampler2D t,vec2 p){return texture2D(t,readUV(p));}

    uniform vec4 glows[6],diffuser[6];
    uniform float peek;
    uniform mat4 localBeam;
    uniform vec3 eyePos;
    ${bladeBlurGLSL}
    float visibleThroughGlass(vec2 pos){
          vec4 shade=sceneRead(inside,pos);
          if(abs(sweepExposure.x)>.000001){
            const float C=${cos(paneTilt)},S=${sin(paneTilt)};
            vec3 dir=normalize((localBeam*vec4(pos*2.-1.,1.,1.)).xyz);
            float reach=(${paneZ}+S*(eyePos.y-.943)-C*(eyePos.z+1.077))/min(-.05,C*dir.z-S*dir.y);
            vec3 wp=eyePos+dir*reach;
            vec2 glass=vec2(wp.x,C*(wp.y-.943)+S*(wp.z+1.077));
            shade=exposeWipers(shade,pos,glass);
          }
          return 1.-shade.a*(1.-peek);
    }
    // With subpixel lamps, bilinear filtering of both radiance and the mask
    // squares the coverage and makes a steady light flicker. Integrate the
    // actual surviving emitter area once per texel, using its HDR intensity.
    vec3 distantPower(vec4 lamp,vec3 intensity){
      vec2 size=vec2(textureSize(tex,0).x,readRows.w),r=lamp.zw*size;
      vec2 p=lamp.xy*size;
      ivec2 lo=max(ivec2(0),ivec2(floor(p-r))-ivec2(2));
      ivec2 hi=min(ivec2(size),ivec2(ceil(p+r))+ivec2(2));
      // Sample compact 4x4 grid from the pre-masked 1/8 buffer (eliminates huge pixel loop)
      float area=0.;
      for(int j=0;j<4;j++)for(int i=0;i<4;i++){
        vec2 f=(vec2(float(i),float(j))+.5)/4.;
        vec2 uv=clamp(mix(lamp.xy-lamp.zw,lamp.xy+lamp.zw,f),vec2(0.),vec2(1.));
        area+=texture2D(meterTex,uv).a;
      }
      return intensity*(area/16.);
    }
    void main(){
      vec4 lamp=glows[int(gl_FragCoord.x)];
      vec3 power=vec3(0.);
      vec4 distant=diffuser[int(gl_FragCoord.x)];
      if(lamp.w>0.&&distant.a<1.){
        // 3x3 bilinear integration over the 1/8 pre-masked buffer (9 taps vs 135x22!)
        for(int j=-1;j<=1;j++)for(int k=-1;k<=1;k++){
          vec2 offset=vec2(float(k)*.66,float(j)*.66);
          vec2 pos=lamp.xy+offset*lamp.zw;
          if(any(lessThan(pos,vec2(0.)))||any(greaterThan(pos,vec2(1.))))continue;
          power+=texture2D(meterTex,pos).rgb;
        }
        power/=9.;
      }
      if(lamp.w>0.&&distant.a>0.)power=mix(power,distantPower(lamp,distant.rgb),distant.a);
      gl_FragColor=vec4(power/2.25,1.);
    }`
      });
      piece(meter, new T.PlaneGeometry(2, 2), material);
      return (st) => {
        illuminatePane?.(st);
        for (let j = 0; j < 6; j++) {
          const p = st.sorted[j], proj = u.glows.value[j];
          proj.set(0, 0, 0, 0);
          if (p.w < 0) {
            diffuser[j].set(0, 0, 0, 0);
            continue;
          }
          const v = lanternOpticalCentre(V(p.x, p.y + 0.055, p.z)).applyMatrix4(wc.matrixWorldInverse), z = -v.z;
          if (z <= 0.2 || z >= forwardLampRange) continue;
          const a = wc.projectionMatrix.elements[5] * 0.5 / z;
          const x = 0.5 + v.x * a / wc.aspect, y = 0.5 + v.y * a;
          if (x < -0.06 || x > 1.06 || y < -0.06 || y > 1.06) continue;
          proj.set(x, y, a * 0.344 / wc.aspect, a * (0.113 + 0.15 * Math.min(0.5, Math.abs(v.y / z))));
          const dist = lampOpticalDistance(v.length()), lit = lampEmitter(p.w).uniforms.radiance.value;
          const air = Math.exp(-dist * (0.014 + 5e-3 * lightUniforms.skyGlow.value + 53e-6 * dist));
          diffuser[j].set(lit.r * air, lit.g * air, lit.b * air, smoothEdge(39, 61, z));
        }
        const mw = Math.max(16, Math.ceil((cockpit.width || w) / 8));
        const mh = Math.max(9, Math.ceil((cockpit.height || h) / 8));
        if (meterDown.width !== mw || meterDown.height !== mh) meterDown.setSize(mw, mh);
        renderer.setRenderTarget(meterDown);
        renderer.render(downScene, eyeQuad);
        renderer.setRenderTarget(target);
        renderer.render(meter, eyeQuad);
      };
    }
    const optics = `
uniform sampler2D lightMeter;
vec3 cameraScatter(vec2 uv,vec2 grain,float streak,float grit${phoneLayout ? "" : ",bool pane"}){
 vec2 aspect=vec2(1.777778,1.)*sensorCrop;
 vec3 result=vec3(0.);
 for(int i=0;i<6;i++) {
   vec4 lamp=glows[i];
   if(lamp.w==0.)continue;
   vec3 meter=texelFetch(lightMeter,ivec2(i,0),0).rgb;
   float energy=dot(meter,vec3(.22,.69,.09));
   if(energy<.00005)continue;
   vec2 axis=(lamp.xy-.5)*aspect;
   vec2 p=(uv-lamp.xy)*aspect;
   float magnify=clamp(125.*lamp.z*sensorCrop.x,.28,1.35);
   float vis=magnify/(.75+.42*energy);
   float r=length(p);
   float core=1.38/(1.+r*r*8350.)+.056*exp(-r*13.);
   // A narrow diffraction streak, longer in the red wavelength band.
   float along=abs(p.x),across=abs(p.y+.017*p.x);
   vec3 streaks=exp(-along*vec3(8.5,10.5,13.))*
           (.65*exp(-across*480.)+.125*exp(-across*99.));
   float rays=abs(p.y*.642+p.x*.766);
   float rayB=abs(p.y*.642-p.x*.766);
   vec3 star=vec3(.36*(exp(-rays*545.)+exp(-rayB*545.))*exp(-r*24.));
   // Defocused internal reflection on the optical axis with slight
   // lateral chromatic aberration. The camera body rolls with this frame.
   vec2 q=(uv-.5)*aspect;
   vec3 ghost=vec3(length(q+axis*.46),length(q+axis*.48),length(q+axis*.50));
   vec3 ring=(ghost-.052)*69.;
   vec3 echo = vec3(length(q-axis*.34),length(q-axis*.36),length(q-axis*.38));
   vec3 inner = vec3(.018,.035,.038)*exp(-echo*echo*1180.);
   vec3 opticsGhost=vec3(.007,.021,.018)*exp(-ring*ring)+
               vec3(.006,.009,.012)*exp(-dot(q+axis*.91,q+axis*.91)*105.);
   vec2 refracted=p+grain*.015;
   float wet=(streak*2.7+.82*grit)/(1.+148.*dot(refracted,refracted));
   ${phoneLayout ? "" : "if(pane&&i<3)wet*=1.-wetSpectrum[i].w;"}
   result+=meter*vis*(vec3(core+wet*(1.-peek))+streaks+star+opticsGhost+inner);
 }
 return result;
}`;
    function makeBonnet(T2, renderer2, cam2, wc2, uniforms, cockpit2) {
      const shell = new T2.Scene(), centre = 0.326, half = 0.8755, track = 0.735;
      const axle = -1.666, bumper = axle - 0.846, lip = bumper + 0.104;
      const transform = new T2.Matrix4();
      const paint = new T2.ShaderMaterial({
        uniforms: { ...lightUniforms, intoWorld: { value: transform } },
        vertexShader: `
   uniform mat4 intoWorld;
   varying vec3 pos,N,V;
   varying vec2 panel;
   void main(){
     mat3 R=mat3(intoWorld);
     pos=(intoWorld*vec4(position,1.)).xyz;
     V=R*(cameraPosition-position);
     N=R*normal;
     panel=position.xz;
     gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
        fragmentShader: WORLD_SHADOWS + `
   ${STREET_LAMP_GLSL}
   varying vec3 pos,N,V;
   varying vec2 panel;
   uniform vec4 lamps[6];
   void main(){
     vec3 n=normalize(N),v=normalize(V);
     float nv=max(.0005,dot(n,v));
     float d=abs(panel.x-.326);
     float fold=.699+.054*(panel.y+1.66);
     float seam=1.-smoothstep(.0012,.004+fwidth(d)*.48,abs(d-fold));
     // Damp dark graphite, a softened clear coat over a diffuse base.
     vec3 pigment=vec3(.042,.046,.050)*(1.-.86*seam);
     float a=.088+.078*seam;
     float a2=a*a;
     vec3 radiance=vec3(0.);
     for(int i=0;i<6;i++){
       vec4 src=lamps[i];
       vec3 to=src.xyz-pos;
       float r=dot(to,to)+.1;
       if(r>=1250.)continue;
       vec3 l=to*inversesqrt(r);
       float nl=max(dot(n,l),0.);
       if(nl<=0.)continue;
       vec3 h=normalize(l+v);
       float nh=max(dot(n,h),0.);
       float f=.04+.96*pow(1.-clamp(dot(h,v),0.,1.),5.);
       float den=1.-nh*nh*(1.-a2);
       float D=a2/(3.14159265*den*den);
       float gv=nl*sqrt(nv*nv*(1.-a2)+a2);
       float gl=nv*sqrt(nl*nl*(1.-a2)+a2);
       float spec=.5*f*D/max(gv+gl,.0001);
       float beam=(.35+.65*smoothstep(-.05,.8,l.y))*60./(r+5.);
       vec3 E=lampSurfaceColor(src.w);
       E*=nl*beam*(1.-smoothstep(230.,1250.,r))*lampShadow(i,pos,n);
       radiance+=E*(pigment*(1.-f)+spec*(1.-.8*seam));
     }
     gl_FragColor=vec4(radiance,1.);
   }`
      });
      const profile = [
        [0, 0.911],
        [0.045, 0.918],
        [0.21, 0.903],
        [0.43, 0.882],
        [0.68, 0.852],
        [0.92, 0.814],
        [1.1, 0.775],
        [1.18, 0.748],
        [1.225, 0.711],
        [1.3, 0.615]
      ];
      const mesh = mouldMesh(shell, paint, "Bonnet and fender crowns", 256, 56, (u2, t) => {
        const dx = (2 * u2 - 1) * half * (1 - 0.038 * t * t);
        const x = centre + dx, d = abs(dx), p = d / half;
        const rear = -1.17 + 0.046 * p * p, front = lip + 0.09 * p ** 4;
        const z = mix(rear, front, t);
        const offset = -z - 1.17;
        const roll = curve(profile, max(0, offset)) - 0.083 * max(0, t - 0.86) ** 2 * 50;
        const crease = 0.409 - 0.227 * t;
        const centrePad = 5e-3 * (1 - T2.MathUtils.smoothstep(d, crease - 0.023, crease + 0.032));
        const ridge = 35e-4 * bell(d, crease, 0.022);
        const shoulder = 0.017 * bell(d, track, 0.075) * bell(z, axle, 0.493);
        const hem = 2e-3 * bell(d, 0.699 + 0.054 * (z + 1.66), 6e-3);
        const y = roll + centrePad + ridge - 0.021 * p * p - 0.131 * p ** 26 + shoulder - hem;
        return [x, y, z];
      });
      const target = trackRT(new T2.WebGLRenderTarget(cockpit2.width, Math.ceil(cockpit2.height * 0.25), { type: rtType, samples: Math.min(2, cockpit2.samples), resolveDepthBuffer: !handheld }));
      const bodyCam = new T2.PerspectiveCamera(), clip = new T2.Matrix4(), crop = new T2.Matrix4();
      const region = new T2.Vector2(), point = V();
      uniforms.bonnetTex = { value: target.texture };
      uniforms.bonnetRect = { value: region };
      const attr = mesh.geometry.attributes.position, anchors = [];
      for (let i = 0; i <= 256; i += 8) for (let j of [0, 4, 12, 24, 32, 44, 50, 56])
        anchors.push(V().fromBufferAttribute(attr, i * 57 + j));
      return function renderBonnet(peek2) {
        region.set(0, 0);
        if (peek2) return;
        transform.multiplyMatrices(wc2.matrixWorld, cam2.matrixWorldInverse);
        clip.multiplyMatrices(cam2.projectionMatrix, cam2.matrixWorldInverse);
        let lo = 1, hi = 0;
        for (const v of anchors) {
          point.copy(v).applyMatrix4(clip);
          if (abs(point.x) > 1.24 || point.z > 1 || point.z < -1) continue;
          const y = 0.5 + 0.5 * point.y;
          lo = min(lo, y);
          hi = max(hi, y);
        }
        if (lo > hi || hi < -0.04 || lo > 1.04) return;
        const width = cockpit2.width, height = cockpit2.sensorHeight || cockpit2.height, rows = Math.ceil(height * 0.25);
        const aa = Math.min(2, cockpit2.samples);
        if (target.samples !== aa) {
          target.dispose();
          target.samples = aa;
        }
        target.setSize(width, rows);
        const start = max(0, Math.floor(lo * height) - 12);
        const end = min(height, Math.ceil(hi * height) + 12);
        const size = max(rows, end - start);
        if (start >= height || end <= 0) return;
        const origin = min(height - size, start) / height, span = size / height;
        region.set(origin, span);
        crop.set(1, 0, 0, 0, 0, 1 / span, 0, (1 - 2 * origin - span) / span, 0, 0, 1, 0, 0, 0, 0, 1);
        bodyCam.copy(cam2, false);
        bodyCam.projectionMatrix.multiplyMatrices(crop, cam2.projectionMatrix);
        bodyCam.projectionMatrixInverse.copy(bodyCam.projectionMatrix).invert();
        renderer2.setRenderTarget(target);
        renderer2.render(shell, bodyCam);
      };
    }
    const bonnetSampling = `
 uniform sampler2D bonnetTex;
 uniform vec2 bonnetRect;
 vec3 overBody(vec3 road,vec2 coord){
   float row=(coord.y-bonnetRect.x)/max(.0001,bonnetRect.y);
   if(bonnetRect.y<=0.||row<=0.||row>=1.)return road;
   vec4 paint=texture2D(bonnetTex,vec2(coord.x,row));
   return paint.rgb+(1.-paint.a)*road;
 }
`;
    const driverShutter = `
uniform sampler2D driverFlow;
uniform float driverExposure;
vec4 driverPixel(vec2 uv) {
  vec4 mid=sceneRead(inside,uv);
  if(driverExposure<.01)return mid;
  vec4 mainFlow=textureLod(driverFlow,uv,0.);
  vec4 field=textureLod(driverFlow,uv,1.42);
  if(mainFlow.a+field.a<.004)return mid;
  vec4 f=mix(field,mainFlow,smoothstep(.04,.40,mainFlow.a));
  vec2 du=f.xy*driverExposure/max(f.a,.001);
  float span=length(du*vec2(1920.,1080.));
  if(span<.7)return mid;
  du*=min(1.,32./span);
  // A motion silhouette can extend a few pixels past the glove. For a
  // stationary centre only gather samples actually covered by that mesh.
  float moving=smoothstep(.0,.56,mainFlow.a);
  vec4 sum=mid; float total=1.;
  for(int j=-5;j<=5;j++){
    if(j==0)continue;
    float t=float(j)/11.;
    vec2 sampleUV=uv+du*t;
    vec4 reach=textureLod(driverFlow,sampleUV,0.);
    float insideMoving=smoothstep(.07,.82,reach.a);
    float valid=mix(insideMoving,1.,moving);
    float w=1.-1.48*t*t;
    // At a solid pixel an empty tap beyond the windshield sill has no
    // cabin colour to contribute. Keep the opaque backing there. Motion
    // over the glass can still extend the glove silhouette outwards.
    vec4 tap=sceneRead(inside,sampleUV);
    tap+=mid*((1.-tap.a)*smoothstep(.97,.999,mid.a));
    sum+=mix(mid,tap,valid)*w;
    total+=w;
  }
  return mix(mid,sum/total,smoothstep(.7,2.4,span));
}
`;
    function driverShutterPass(T2, renderer2, cam2, rig, uniforms) {
      const flow = trackRT(new T2.WebGLRenderTarget(640, 360, {
        type: rtType,
        depthBuffer: true,
        generateMipmaps: true,
        minFilter: T2.LinearMipMapLinearFilter,
        magFilter: T2.LinearFilter
      }));
      const scene = new T2.Scene();
      uniforms.driverFlow = { value: flow.texture };
      uniforms.driverExposure = { value: 0 };
      const inverse = new T2.Matrix4();
      const parts = rig.movingParts.map((root) => {
        const transform = new T2.Matrix4(), before = new T2.Matrix4(), pairs = [];
        const mat = new T2.ShaderMaterial({
          uniforms: { past: { value: transform } },
          vertexShader: `
      #include <common>
      #include <morphtarget_pars_vertex>
      uniform mat4 past;
      varying vec4 priorClip;
      void main(){
        #include <begin_vertex>
        #include <morphtarget_vertex>
        vec4 world=modelMatrix*vec4(transformed,1.);
        gl_Position=projectionMatrix*viewMatrix*world;
        priorClip=projectionMatrix*viewMatrix*past*world;
      }`,
          fragmentShader: `
      varying vec4 priorClip;
      void main(){
        vec2 uv=gl_FragCoord.xy/vec2(640.,360.);
        vec2 offset=uv-(.5*priorClip.xy/max(.017,priorClip.w)+.5);
        gl_FragColor=vec4(clamp(offset,vec2(-.08),vec2(.08)),0.,1.);
      }`
        });
        root.traverse((ob) => {
          if (!ob.isMesh) return;
          if (root === rig.movingParts[0] && /Trim|seams|stitches|bezel|reveal|recess/i.test(ob.name)) return;
          const geo = ob.name === "Hand-finished rim" ? new T2.TorusGeometry(0.178, 0.018, 10, 84) : ob.geometry;
          const proxy = new T2.Mesh(geo, mat);
          proxy.matrixAutoUpdate = false;
          if (ob.morphTargetInfluences) proxy.morphTargetInfluences = ob.morphTargetInfluences;
          scene.add(proxy);
          pairs.push([ob, proxy]);
        });
        return { root, before, transform, pairs };
      });
      function begin(st, prior) {
        uniforms.driverExposure.value = 0;
        if (abs(st.angle - prior.angle) < 45e-4 && (abs(st.angle) < 0.55 || abs(st.gripMotion - prior.gripMotion) < 0.09) && abs(st.hbReach - prior.hbReach) < 8e-4 && abs(st.hbLift - prior.hbLift) < 1e-3 && abs(st.shift - prior.shift) < 1e-4 && abs(st.leftHold - prior.leftHold) < 1e-3 && abs(st.leftGrip - prior.leftGrip) < 45e-4) return;
        rig.pose(prior);
        for (const p of parts) {
          p.root.updateWorldMatrix(true, false);
          p.before.copy(p.root.matrixWorld);
        }
        uniforms.driverExposure.value = 0.7;
      }
      function draw() {
        if (!uniforms.driverExposure.value) return;
        for (const p of parts) {
          p.transform.multiplyMatrices(p.before, inverse.copy(p.root.matrixWorld).invert());
          for (const [ob, proxy] of p.pairs) proxy.matrix.copy(ob.matrixWorld);
        }
        renderer2.setRenderTarget(flow);
        renderer2.render(scene, cam2);
      }
      return { begin, draw };
    }
    const FX_SHADER = `
uniform sampler2D tex,inside,depth;
uniform vec2 sensorCrop;
uniform float noiseOrigin;
uniform vec4 readRows;
vec2 readUV(vec2 p){return vec2(p.x,p.y*readRows.x+readRows.y);}
vec4 sceneRead(sampler2D t,vec2 p){return texture2D(t,readUV(p));}

uniform float tick,view,peek,actionLens,directFinish,rallyFlash,eyelids,frostEdge,dashGlow;
uniform vec3 grimeState;
uniform vec2 spray,sideWet;
uniform sampler2D slushMap;
uniform vec2 filmSize, slushSize;
uniform vec3 slushTint;
uniform float slushOn;
uniform vec4 glows[6];
uniform mat4 previous,localBeam;
uniform vec3 eyePos;
varying vec2 v;
${paneLightGLSL}
${optics}
${bonnetSampling}
float random2(vec2 a){vec3 p=fract(a.xyx*vec3(.1031,.1030,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float valueNoise(vec2 p){
 vec2 id=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(random2(id),random2(id+vec2(1.,0.)),f.x),mix(random2(id+vec2(0.,1.)),random2(id+vec2(1.)),f.x),f.y);
}
${wetGlass}
${bladeBlurGLSL}
${driverShutter}
vec3 glassGrain(vec2 p,float frequency,float density){
 vec2 q=frequency*p;
 vec2 id=floor(q);float h=random2(id);
 vec2 a=(fract(q)-.5)+vec2(random2(id+6.),random2(id+2.))*.61-.305;
 a.y*=.82+random2(id+4.)*.52;
 float r=length(a)/(.078+.172*h);
 float aa=max(.12,fwidth(r)*.38);
 float m=(1.-smoothstep(1.-aa,1.+aa,r))*smoothstep(1.-density,1.02,h);
 return vec3(a*4.,1.)*m;
}
void main(){
 vec2 uv=v,screen=v-.5;
 vec2 optical=screen*sensorCrop;
 float rd=dot(optical,optical);
 // Inverse equidistant projection of the two synchronized perspective
 // cameras. Use physical image radius, not square-normalized uv distance.
 vec2 sensor=optical*vec2(1.7777778,1.);
 float r2=dot(sensor,sensor)/1.04012346;
 const float maxAngle=1.06;
 float theta=max(.0001,maxAngle*sqrt(r2));
 float factor=.998*(maxAngle/tan(maxAngle))*tan(theta)/theta;
 uv=.5+screen*mix(1.+.04*(rd-.5),factor,actionLens);
 vec4 interior=driverPixel(uv)*(1.-peek);
 vec3 outside=vec3(0.);
 float vel=0.;
 if(interior.a<.999){
   vec3 dir=normalize((localBeam*vec4(uv*2.-1.,1.,1.)).xyz);

   // Intersect the actual sloping contact plane of the wipers. Projecting
   // through the cockpit camera also pins water to the glass while looking around.
   const float C=${cos(paneTilt)},S=${sin(paneTilt)};
   float reach=(${paneZ}+S*(eyePos.y-.943)-C*(eyePos.z+1.077))/min(-.05,C*dir.z-S*dir.y);
   vec3 wp=eyePos+dir*reach;
   vec2 glass=vec2(wp.x,C*(wp.y-.943)+S*(wp.z+1.077));
   bool windshield=wp.x>-.474&&wp.x<1.135;
   if(windshield)interior=exposeWipers(interior,uv,glass);
   if(!windshield){
    float side=(dir.x<0.?-.49:1.13);
    vec3 pane=eyePos+dir*(side-eyePos.x)/dir.x;
    glass=vec2(-pane.z,pane.y-.935);
   }
   vec4 state=vec4(0.),marks=vec4(0.);
   vec2 slope=vec2(0.);
   float grad=valueNoise(glass*30.);
   float grit=0.;
   vec3 drops=vec3(0.);
   if(windshield){
     vec2 local=(glass+vec2(.5,.041))/vec2(1.656,.621);
     vec2 eps=1./max(vec2(1.),filmSize);
     state=texture2D(film,local);
     float hx=texture2D(film,local-vec2(eps.x,0.)).r-texture2D(film,local+vec2(eps.x,0.)).r;
     float hy=texture2D(film,local-vec2(0.,eps.y)).r-texture2D(film,local+vec2(0.,eps.y)).r;
     slope=vec2(hx,hy);
     marks=wipeMarks(glass);
     float frost=max(smoothstep(.382,.503,glass.y+.027*(grad-.5)),max(
       1.-smoothstep(-.46,-.337,glass.x),smoothstep(.866,1.099,glass.x)));
     frost*=1.-marks.w*.76;
     grit=frost*(.093+.706*valueNoise(glass*263.)*grad);
     drops=glassGrain(glass,155.,.022+.37*frost);
   }else{
     float wet=dir.x<0.?sideWet.x:sideWet.y;
     drops=glassGrain(glass,46.,.019+.106*wet)+glassGrain(glass,137.,.056+.212*wet);
   }
   vec4 slush=vec4(0.);
   vec2 flow=vec2(0.);
   if(slushOn>.5&&peek<.5){
     vec2 grid=windshield?(glass+vec2(.5,.041))*(2304./1.656):
               (glass+vec2(.12,.06))*960.;
     vec2 span=windshield?vec2(2304.,864.):vec2(1152.,512.);
     if(all(greaterThan(grid,vec2(1.5)))&&all(lessThan(grid,span-1.5))){
       vec2 delta=1./vec2(2304.,1376.);
       vec2 gradDelta=1./max(vec2(1.),slushSize);
       vec2 atlasUV=(grid+(windshield?vec2(.0):vec2(dir.x<0.?0.:1152.,864.)))*delta;
       slush=texture2D(slushMap,atlasUV);
       if(dot(slush,vec4(1.))>.001){
         flow=vec2(texture2D(slushMap,atlasUV-vec2(gradDelta.x,0.)).r-texture2D(slushMap,atlasUV+vec2(gradDelta.x,0.)).r,
                   texture2D(slushMap,atlasUV-vec2(0.,gradDelta.y)).r-texture2D(slushMap,atlasUV+vec2(0.,gradDelta.y)).r);
         if(!windshield&&dir.x>0.)flow.x=-flow.x;
       }
     }
   }
   vec2 ripple=vec2(grad-.4,grad-.65);
   vec2 bent=slope*vec2(.018,.029)*(1.-state.b*.72)
        +flow*vec2(.023,.037)*(1.-slush.b*.73);
   vec2 refracted=uv+(1.-peek)*(.0055*drops.xy+.0013*grit*ripple+
                     bent+(.0012*marks.x+.0036*marks.y+.0042*marks.z)*ripple);

   float z=texture2D(depth,readUV(uv)).r;
   vec4 src=previous*vec4(uv*2.-1.,z*2.-1.,1.);
   vec2 dv=(src.xy/src.w*.5+.5-uv);
   vel=length(dv);dv*=min(1.,.049/max(.0001,vel));
   float jitter=random2((gl_FragCoord.xy+vec2(0.,directFinish*noiseOrigin))+tick*213.)-.5;
   vec3 smear=vec3(0.);
   if(vel>0.0005){
     for(int i=0;i<13;i++){
       float u=(float(i)-6.+jitter)/12.;
       smear+=sceneRead(tex,clamp(refracted+u*dv,vec2(.0002),vec2(.9998))).rgb;
     }
     smear/=13.;
   }else{
     smear=sceneRead(tex,clamp(refracted,vec2(.0002),vec2(.9998))).rgb;
   }
   outside=overBody(smear,refracted);

   float streak=clamp(drops.z*.71-drops.y*.68,.0,1.3);
   float rim=clamp(length(slope)*1.81,0.,1.);
   float wetSpark=max(0.,-.89*slope.y+.28*slope.x);
   float filmGlint=wetSpark*.42+state.b*.076+.032*state.a+.052*marks.y+.043*marks.x;
${phoneLayout ? `   vec3 through=outside+cameraScatter(uv,drops.xy+slope*.58,streak+filmGlint,grit);
   float luma=dot(through,vec3(.24,.65,.11));
   outside=through+(1.-peek)*((vec3(luma*.97)-through)*grit+vec3(luma)*(1.36*grit+streak*1.72)-through*.28*max(0.,drops.y));
` : `   vec3 through=outside+cameraScatter(uv,drops.xy+slope*.58,streak+filmGlint,grit,windshield);
   // Direct flares belong to the lens. Avoid imprinting their disappearance
   // onto all the droplets at the cabin header. Retain the road's hue.
   vec3 scattered=windshield?outside:through;
   float luma=dot(scattered,vec3(.24,.65,.11));
   vec3 glassColor=windshield?mix(vec3(luma),scattered,.7):vec3(luma);
   outside=through+(1.-peek)*((vec3(luma*.97)-scattered)*grit+glassColor*(1.36*grit+streak*1.72)-scattered*.28*max(0.,drops.y));
`}   if(windshield&&peek<.5){
     // The tiny image inside a bead samples the actual scene. No constant
     // white sprites or light source attached to the camera.
     vec3 nearRoad=sceneRead(tex,clamp(vec2(uv.x+.037*slope.x,.45+.074*slope.y),vec2(.002),vec2(.998))).rgb;
     vec3 behind=overBody(sceneRead(tex,uv).rgb,uv);
     vec2 softUV=clamp(uv+.007*ripple,vec2(.002),vec2(.998));
     vec3 softened=overBody(sceneRead(tex,softUV).rgb,softUV);
     float smearFilm=clamp(.142*marks.x+.156*marks.y+.126*marks.z,0.,.32);
     outside=mix(outside,softened,smearFilm);
     outside*=1.-.071*state.a-.31*rim-.155*max(.0,slope.y)-.07*state.g;
     outside+=min(nearRoad,vec3(1.6))*(.245*wetSpark+.037*state.a+.036*marks.y+.016*marks.x);
     outside+=behind*(.063*marks.x+.14*marks.y+.125*marks.z);
     vec3 frostColor=min(vec3(1.65),mix(softened,nearRoad,.44)*vec3(.95,.986,1.02));
     outside=mix(outside,frostColor,state.b*.52);
     if(grimeState.x>.004||grimeState.y>.004||grimeState.z>.004){
       vec4 gi=wipeGrimeInfo(glass);
       float insideAmt=mix(grimeState.z,grimeState.y,gi.y);
       float baseGrime=mix(grimeState.x,insideAmt,gi.x);
       float saltN=valueNoise(glass*42.)*.52+valueNoise(glass*118.+vec2(5.1,2.7))*.31+valueNoise(glass*280.+vec2(1.9,8.3))*.17;
       float edgeSalt=clamp((1.-smoothstep(.03,.46,glass.y))*.55+smoothstep(.16,.68,abs(glass.x-.28))*.45+.24,0.,1.);
       float streakHaze=gi.x*smoothstep(.04,.45,max(grimeState.y,grimeState.z*.38))*(.22+.78*marks.x*.65+.35*valueNoise(vec2(length(glass-vec2(${blades[0].pivotX},${blades[0].pivotY}))*540.,1.7)));
       float rimCrust=gi.w*smoothstep(.06,.6,grimeState.x)*(.58+.52*saltN);
       float bowAmt=gi.z*smoothstep(.04,.55,max(grimeState.z,grimeState.y*.7))*(.65+.45*saltN);
       float grimeMask=clamp(baseGrime*(.28+.72*saltN)*edgeSalt*.78+rimCrust*.34+streakHaze*.16+bowAmt*.36,0.,.82);
       vec3 saltColor=mix(vec3(.33,.37,.43),vec3(.48,.52,.56),saltN*.45);
       vec3 saltTint=mix(softened,saltColor,.42+rimCrust*.18);
       vec3 waveTint=mix(softened,vec3(.56,.62,.69),.34)+nearRoad*.12;
       outside=mix(outside,saltTint,grimeMask);
       outside=mix(outside,waveTint,clamp(bowAmt*.48,0.,.42));
     }
     ${phoneLayout ? "" : "outside+=wetLight(wp,dir,slope,drops,state,marks.y+marks.x,grit);"}
   }
   if(dot(slush,vec4(1.))>.001){
     float lensEdge=clamp(1.6*length(flow),0.,1.);
     float spark=max(0.,-.94*flow.y+.22*flow.x);
     vec3 bounce=sceneRead(tex,clamp(vec2(uv.x+.026*flow.x,.427+.042*flow.y),vec2(.002),vec2(.998))).rgb;
     bounce=min(vec3(.48),bounce);
     float water=slush.g+.33*slush.a;
     outside*=1.-.093*water-.31*lensEdge-.125*max(0.,flow.y);
     // The lower meniscus picks up a narrow reflection of the illuminated
     // snow beneath the car. A dark treeline should not swallow the trail.
     vec2 groundUV=vec2(.5+.18*(uv.x-.5)+.047*flow.x,.423+.028*flow.y);
     vec3 under=min(vec3(.48),sceneRead(tex,groundUV).rgb);
     vec3 glint=mix(bounce,under,windshield?.23:.77)+.71*slushTint;
     float trace=slush.a*(.46+.33*valueNoise(glass*231.)+.48*lensEdge);
     outside+=glint*(.48*spark+.118*trace+.029*water+.052*slush.g*lensEdge)
               *(1.-.86*slush.b);
     // From the cabin the wet core is backlit. Let the moving scene show
     // through its irregular depth, with weak reflected light on wet grains.
     float transmission=mix(1.,exp(-1.34*slush.b),.5);
     vec3 incident=.76*slushTint+.24*bounce;
     vec3 scatter=incident/(1.+8.*dot(incident,vec3(.24,.65,.11)));
     vec3 crystal=scatter*(.105+.078*(1.-slush.b)+.26*spark);
     outside=mix(crystal,outside,transmission);
   }
   if(windshield&&peek<.5){
     ${interlayer}
   }

 }
 vec3 rgb=outside*(1.-interior.a)+interior.rgb;
 // Photographic rolloff on direct lights, preserving detail below middle grey.
 rgb=max(vec3(.0),rgb);
 rgb=mix(rgb*.76,rgb,interior.a);
 rgb=(rgb*(1.73*rgb+.21))/(rgb*(1.87*rgb+.925)+.147);
 rgb*=(1.-.49*rd)*(1.-actionLens*.39*r2*r2);
 if(frostEdge>.005&&peek<.5){
   float edgeR=smoothstep(.34,.72,length(screen*vec2(1.06,1.18)));
   float crystal=valueNoise(uv*28.)*.55+valueNoise(uv*74.+vec2(3.7,1.9))*.45;
   float iceM=edgeR*smoothstep(.28,.86,crystal)*frostEdge*.19;
   rgb=mix(rgb,rgb*vec3(.88,.95,1.08)+vec3(.028,.040,.058),iceM);
 }
 if(dashGlow>.005&&peek<.5){
   float bottomWarm=smoothstep(.54,.0,v.y)*(1.-smoothstep(.0,.56,abs(screen.x)));
   rgb+=vec3(.032,.012,.004)*bottomWarm*dashGlow;
 }
 if(rallyFlash>0.){
   float glow=rallyFlash*(.11+.89*smoothstep(.018,.40,dot(screen,screen)));
   rgb*=vec3(1.,1.-.24*glow,1.-.27*glow);
   rgb+=vec3(.055,.0012,.0007)*glow;
 }
 // Soft asymmetric eyelids. The upper lid travels farther and both
 // sides taper towards the temples. No extra textures or full-screen pass.
 if(eyelids>0.){
   float edge=4.*screen.x*screen.x;
   float gap=1.-eyelids;
   float seam=.435-.058*edge+.016*screen.x;
   float upper=seam+gap*(.77-.315*edge*eyelids);
   float lower=seam-gap*(.63-.23*edge*eyelids);
   float softness=.115+.055*gap;
   float light=(1.-smoothstep(upper-softness,upper+softness,v.y))*
               smoothstep(lower-softness,lower+softness,v.y)*smoothstep(.0,.24,gap);
   rgb*=light*light*(1.-.33*eyelids);
 }
 gl_FragColor=vec4(rgb,1.);
 if(directFinish>.5){
   #include <colorspace_fragment>
   gl_FragColor.rgb+=(random2((gl_FragCoord.xy+vec2(0.,directFinish*noiseOrigin))+floor(tick*24.)*71.)-.5)*.028;
 }
}
`;
    function winterParticles() {
      const noise = new Uint8Array(256 * 256);
      for (let i = 0; i < noise.length; i++) noise[i] = rnd() * 256;
      const tile = new T.DataTexture(noise, 256, 256, T.RedFormat);
      tile.wrapS = tile.wrapT = T.RepeatWrapping;
      tile.magFilter = tile.minFilter = T.LinearFilter;
      tile.needsUpdate = true;
      const uni = {
        ...lightUniforms,
        time: { value: 0 },
        velocity: { value: 0 },
        snowDensity: { value: activeWeather.snowRate },
        windX: { value: activeWeather.windX },
        windZ: { value: activeWeather.windZ },
        carVelocity: { value: V() },
        noiseTile: { value: tile },
        centreline: { value: snowProfileMap(T, roadX) }
      };
      const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1));
      const N = 5390, slots = 2150;
      g.instanceCount = N;
      const j = new Float32Array(N * 4), births = new Float32Array(N * 4), launches = new Float32Array(N * 4);
      for (let i = 0; i < 4810; i++) {
        j[i * 4] = rnd();
        j[i * 4 + 1] = rnd();
        j[i * 4 + 2] = rnd();
        j[i * 4 + 3] = i < slots ? i % 6 ? 1 : 0 : 2;
      }
      let sequence = 879153;
      const nextFlake = () => (sequence = Math.imul(sequence, 1664525) + 1013904223 >>> 0) / 4294967296;
      for (let i = 4810; i < N; i++) {
        j[i * 4] = nextFlake();
        j[i * 4 + 1] = nextFlake();
        j[i * 4 + 2] = nextFlake();
        j[i * 4 + 3] = 3;
      }
      g.setAttribute("seed", new T.InstancedBufferAttribute(j, 4));
      const origins = new T.InstancedBufferAttribute(births, 4).setUsage(T.DynamicDrawUsage);
      const vectors = new T.InstancedBufferAttribute(launches, 4).setUsage(T.DynamicDrawUsage);
      g.setAttribute("originTime", origins);
      g.setAttribute("launch", vectors);
      const p = piece(world, g, new T.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false, side: T.FrontSide, vertexShader: `
 attribute vec4 seed,originTime,launch;
 ${snowTerrainGLSL}
 uniform float time,velocity,snowDensity,windX,windZ;
 uniform vec3 aim,car,carVelocity,beamUp;
 ${LOW_BEAM}
 ${STREET_LAMP_GLSL}
 ${INSCRIPTION_LIGHT}
 uniform vec4 lamps[6];
 varying vec2 coord;
 varying vec3 illumination;
 varying float alpha,kind,shift;
 // Approximate streamlines around a moving nose. The undisturbed
 // world positions stay independent of the camera and its orientation.
 vec3 bowFlow(vec3 rel,vec2 flow,vec2 right,float pressure){
   float along=dot(rel.xz,flow);
   float across=dot(rel.xz,right);
   float zone=smoothstep(-2.8,-.25,along)*(1.-smoothstep(.42,4.7,along));
   float influence=zone*pressure*exp(-.50*across*across-.69*(rel.y-.12)*(rel.y-.12));
   float up=.56+.12*abs(across);
   vec2 spread=right*(across*.79)+flow*.105;
   return vec3(spread.x,up,spread.y)*influence;
 }
 void main(){
  kind=seed.w;coord=uv-.5;shift=seed.y;vec3 q;float radius=0.;
  float x=seed.x,y=seed.y,z=seed.z;
  vec3 travel=vec3(0.);
  if(kind<1.5){
    float age=time-originTime.w;
    float life=kind<.5?.39+.17*z:.45+.24*y;
    if(launch.w<=0.||age<0.||age>=life){gl_Position=vec4(3.,3.,1.,1.);return;}
    // Light powder sheds its forward momentum sooner than the icy chips.
    float drag=kind<.5?4.7+y:1.75+1.85*(1.-z);
    float retained=exp(-drag*age);
    float flight=(1.-retained)/drag;
    q=originTime.xyz+launch.xyz*flight;
    q.y-=9.81*(age-flight)/drag;
    float clearance=q.y-snowBase(q.xz);
    if(clearance<=.01){gl_Position=vec4(3.,3.,1.,1.);return;}
    travel=launch.xyz*retained-carVelocity;
    travel.y-=9.81*flight;
    float f=age/life;
    float fade=smoothstep(.005,.056,age)*(1.-smoothstep(.37,1.,f))*smoothstep(.01,.18,clearance);
    if(kind<.5){
      radius=.135+.19*x+min(.58,age*(1.55+1.08*z));
      alpha=fade*(.135+.105*y)*launch.w;
    }else{
      radius=.010+.013*x+.036*pow(z,4.);
      alpha=fade*(.72+.24*y)*launch.w;
    }
  }else{
    // Pick a periodic image of a fixed flake. The camera only chooses
    // which cell to draw. It never advances the flake inside that cell.
    float fall=.62+.72*fract(71.11*z);
    float phase=11.*y+time*(.79+.44*z);
    bool nearFlake=kind>2.5;
    vec3 cell=nearFlake?vec3(21.,7.,23.):vec3(48.,13.,65.);
    float fallRate=fall*(1.+.16*abs(windX));
    q=vec3(x*cell.x+time*windX+.40*sin(phase),y*cell.y-time*fallRate,cell.z*z+time*windZ);
    q.x+=cell.x*floor((car.x-q.x+.5*cell.x)/cell.x);
    q.z+=cell.z*floor((car.z-q.z+(nearFlake?7.:16.))/cell.z);
    // Choose the vertical repeat above this flake's own patch of road.
    // Gravity stays vertical even as the vehicle crests a steep climb.
    float ground=snowBase(q.xz);
    q.y=ground+mod(q.y-ground,cell.y);
    vec3 drift=vec3(windX+.40*(.79+.44*z)*cos(phase),-fallRate,windZ)-carVelocity;
    vec2 flow=-drift.xz/max(.01,length(drift.xz));
    vec2 right=vec2(-flow.y,flow.x);
    float pressure=smoothstep(1.7,22.,velocity)*(.70+.30*z);
    vec3 rel=q-car;
    vec3 warp=bowFlow(rel,flow,right,pressure);
    vec3 later=bowFlow(rel+drift*.008,flow,right,pressure);
    travel=drift+(later-warp)*125.;
    q+=warp;
    float forward=dot(q.xz-car.xz,aim.xz);
    float side=abs(dot(q.xz-car.xz,vec2(-aim.z,aim.x)));
    float clear=max(smoothstep(.35,1.08,forward),smoothstep(.93,1.4,side));
    clear=max(clear,1.-smoothstep(-3.9,-2.8,forward));
    radius=(.009+.018*fract(z*879.))*mix(.8,1.35,clamp((snowDensity-.5)*.6,0.,1.));
    alpha=.46*clamp(snowDensity,.15,2.2)*smoothstep(.0,.6,q.y-ground)*(1.-smoothstep(27.,48.,length(q-car)))*clear;
    alpha*=1.-smoothstep(10.,16.,q.z-car.z);
    if(nearFlake) {
      radius*=.81;
      alpha*=.76*(1.-smoothstep(6.7,10.,abs(q.x-car.x)))*
         (1.-smoothstep(9.,15.7,car.z-q.z))*(1.-smoothstep(4.,6.8,q.z-car.z))*
         (1.-smoothstep(5.5,6.99,q.y-ground));
    }
  }
  vec3 ray=q-car;float head=max(0.,dot(normalize(ray),aim));
  illumination=vec3(.95,.83,.68)*(.19*pow(head,6.)+.81*lampPair(ray))*min(1.2,218./max(.1,dot(ray,ray)));
  for(int i=0;i<6;i++){
    if(lamps[i].w<0.)continue;
    vec3 l=lamps[i].xyz-q;
    vec3 tint=lamps[i].w>1.5?${lastLantern ? "streetHue(lamps[i].w)" : "roseLamp"}*1.36:mix(vec3(.86,.917,1.),vec3(1.56,.72,.24),lamps[i].w);
    illumination+=tint*90./(dot(l,l)+1.);
  }
  ${lastLantern ? "if(wordCenter.w>0.)illumination+=lightFromWords(q,vec3(0.),1.);" : ""}
  illumination*=mix(.72,1.05,z);
  vec4 v=viewMatrix*vec4(q,1.);
  if(kind<1.5){
    alpha*=smoothstep(.64,1.29,-v.z);
    vec3 drift=mat3(viewMatrix)*travel;
    vec2 path=(drift.xy+v.xy*drift.z/max(.65,-v.z));
    float rate=length(path);
    vec2 dir=rate>.001?path/rate:vec2(1.,0.);
    float streak=kind<.5?.27*radius:min(.107,rate*.0065);
    v.xy+=dir*position.x*(radius+streak)+vec2(-dir.y,dir.x)*position.y*radius;
    if(kind>.5)alpha*=clamp(radius/(radius+streak)*2.1,.29,1.);
  }else if(v.z<-.5){
   // Project the relative velocity at this flake's own depth. Its
   // centre advances with the snowfall; the tail follows behind it.
   vec3 drift=mat3(viewMatrix)*travel;
   vec2 velocityXY=drift.xy+v.xy*drift.z/max(.55,-v.z);
   float rate=length(velocityXY);
   vec2 dir=rate>.001?velocityXY/rate:vec2(1.,0.);
   float len=min(min(.218,.063*(-v.z)),rate*.0117);
   v.xy+=dir*(position.x*(radius+len)-len*.17)+vec2(-dir.y,dir.x)*position.y*radius;
   alpha*=clamp(radius/(radius+len)*2.1,.16,1.)*smoothstep(.55,1.42,-v.z);
  }else v.xy+=position.xy*radius;
  gl_Position=projectionMatrix*v;
  if(alpha<.001)gl_Position=vec4(3.,3.,1.,1.);
 }`, fragmentShader: `
 uniform sampler2D noiseTile;
 uniform float time;
 varying vec2 coord;
 varying vec3 illumination;
 varying float alpha,kind,shift;
 void main(){
  float r=dot(coord,coord)*4.; if(r>1.) discard;
  float opacity=alpha;
  if(kind<.5){
   vec2 q=coord*.035+vec2(shift+time*.008,shift*.41+time*.01);
   float gr=texture2D(noiseTile,q).r*.52+texture2D(noiseTile,q*2.5).r*.29+texture2D(noiseTile,q*8.).r*.19;
   opacity*=smoothstep(.18,.83,gr)*pow(1.-r,1.65);
  }else if(kind<1.5){
   float edge=.13*sin(17.*coord.x+shift*31.)*cos(11.*coord.y+shift*18.);
   opacity*=1.-smoothstep(.21,1.,r+edge);
  }else opacity*=(1.-smoothstep(.11,1.,r))*(1.+.62*coord.x);
  gl_FragColor=vec4(illumination,opacity);
 }` }));
      p.frustumCulled = false;
      p.renderOrder = 12;
      let cursor = 0, dirty = false;
      const carry = [0, 0];
      function verticalSpeed(x, s, vx, vz) {
        const dt = 5e-3;
        return (roadAt(s - vz * dt, x + vx * dt) - roadAt(s + vz * dt, x - vx * dt)) / (2 * dt);
      }
      function step(st) {
        if (st.sprayL <= 3e-3 && st.sprayR <= 3e-3) return;
        const c = cos(st.body), s = sin(st.body);
        for (let k = 0; k < 2; k++) {
          const amount = k ? st.sprayR : st.sprayL, side = k ? 1 : -1;
          if (amount <= 3e-3) continue;
          carry[k] += 11.7 * sqrt(amount);
          while (carry[k] >= 1) {
            carry[k]--;
            const a = 4 * cursor;
            cursor = (cursor + 1) % slots;
            const x = j[a], y = j[a + 1], z = j[a + 2], dust = j[a + 3] === 0;
            const offset = side * (0.865 + 0.132 * y), forward = 1.48 + 0.65 * x;
            const across = st.v + forward * st.yawRate + side * (1.8 + 4.3 * y + 1.35 * amount);
            const along = st.u - offset * st.yawRate + 2.7 + 6.6 * x;
            births[a] = st.x + c * offset + s * forward;
            births[a + 2] = -st.s + s * offset - c * forward;
            births[a + 1] = roadAt(-births[a + 2], births[a]) + 0.16 + 0.22 * z;
            births[a + 3] = st.t;
            launches[a] = c * across + s * along;
            launches[a + 2] = s * across - c * along;
            launches[a + 1] = (dust ? 5.15 : 4.05) + 4.22 * z + 1.85 * amount + verticalSpeed(births[a], -births[a + 2], launches[a], launches[a + 2]);
            launches[a + 3] = sqrt(amount);
            dirty = true;
          }
        }
      }
      function update(st) {
        uni.time.value = st.t;
        uni.velocity.value = st.speed;
        uni.snowDensity.value = activeWeather.snowRate;
        uni.windX.value = activeWeather.windX;
        uni.windZ.value = activeWeather.windZ;
        const c = cos(st.body), s = sin(st.body);
        const vx = c * st.v + s * st.u, vz = s * st.v - c * st.u;
        uni.carVelocity.value.set(vx, verticalSpeed(st.x, st.s, vx, vz), vz);
        if (dirty) uploadSpray();
      }
      function uploadSpray() {
        for (const a of [origins, vectors]) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, slots * 4);
          a.needsUpdate = true;
        }
        dirty = false;
      }
      update.checkpoint = () => {
        const saved = structuredClone({ cursor, carry, births, launches, time: uni.time.value, velocity: uni.velocity.value });
        const velocity = uni.carVelocity.value.clone();
        return () => {
          cursor = saved.cursor;
          Object.assign(carry, saved.carry);
          births.set(saved.births);
          launches.set(saved.launches);
          uni.time.value = saved.time;
          uni.velocity.value = saved.velocity;
          uni.carVelocity.value.copy(velocity);
          uploadSpray();
        };
      };
      update.step = step;
      update.reset = () => {
        carry[0] = carry[1] = cursor = 0;
        launches.fill(0);
        dirty = true;
      };
      return update;
    }
    const updSnow = winterParticles();
    function drawLanternLinework(ink, rows, overlay = false) {
      const glyphs = {
        "\u0410": [57, "M0 100L28.5 0L57 100M9 69H48"],
        "\u0411": [49, "M47 0H0V100H22Q49 100 49 73Q49 47 22 47H0"],
        "\u0412": [50, "M0 49H22Q46 49 46 24Q46 0 22 0H0V100H24Q50 100 50 75Q50 49 22 49"],
        "\u0413": [44, "M0 100V0H44"],
        "\u0414": [68, "M0 114V100H68V114M5 100C16 81 17 42 17 0H56V100"],
        "\u0415": [44, "M44 0H0V100H44M0 49H38"],
        "\u0401": [44, "M44 0H0V100H44M0 49H38M11 -19V-11M33 -19V-11"],
        "\u0416": [88, "M44 0V100M0 0L31 49H57L88 0M31 49L0 100M57 49L88 100"],
        "\u0417": [48, "M1 15Q6 -1 23 -1Q46 -1 46 24Q46 48 22 48H14M22 48Q48 48 48 75Q48 101 22 101Q3 101 0 84"],
        "\u0418": [54, "M0 0V100L54 0V100"],
        "\u041A": [53, "M0 0V100M0 49H19L51 0M19 49L53 100"],
        "\u041B": [58, "M0 100C12 98 15 71 15 0H58V100"],
        "\u041C": [70, "M0 100V0L35 79L70 0V100"],
        "\u041D": [53, "M0 0V100M0 49H53M53 0V100"],
        "\u041E": [57, "M0 31Q0 -1 28.5 -1Q57 -1 57 31V69Q57 101 28.5 101Q0 101 0 69Z"],
        "\u041F": [53, "M0 100V0H53V100"],
        "\u0420": [50, "M0 100V0H22Q50 0 50 28Q50 56 22 56H0"],
        "\u0421": [53, "M53 22Q50 -1 27 -1Q0 -1 0 31V69Q0 101 27 101Q50 101 53 78"],
        "\u0422": [54, "M0 0H54M27 0V100"],
        "\u0423": [56, "M0 0L30 71M56 0L25 84Q19 101 5 100"],
        "\u0424": [75, "M37.5 -4V104M37.5 12Q75 12 75 50Q75 88 37.5 88Q0 88 0 50Q0 12 37.5 12Z"],
        "\u0425": [55, "M0 0L55 100M55 0L0 100"],
        "\u0426": [64, "M0 0V100H64V114M52 0V100"],
        "\u0427": [51, "M0 0V34Q0 60 23 60Q40 60 51 52M51 0V100"],
        "\u0428": [80, "M0 0V100H80V0M40 0V100"],
        "\u042C": [49, "M0 0V100H23Q49 100 49 73Q49 46 23 46H0"],
        "\u042F": [51, "M51 100V0H27Q0 0 0 27Q0 54 27 54H51M25 54L0 100"],
        "\u2014": [79, "M0 50H79"],
        ".": [5, "M2 92V100"],
        ",": [9, "M8 92L1 114"],
        "?": [45, "M0 21Q3 -1 23 -1Q45 -1 45 21Q45 33 32 48Q21 60 21 73M21 92V100"],
        " ": [20, ""],
        "\u0419": [54, "M0 0V100L54 0V100M12 -23Q27 -4 42 -23"],
        "\u0429": [92, "M0 0V100H92V114M40 0V100M80 0V100"],
        "\u042A": [67, "M0 0H18V100H41Q67 100 67 73Q67 46 41 46H18"],
        "\u042B": [73, "M0 0V100H23Q49 100 49 73Q49 46 23 46H0M73 0V100"],
        "\u042D": [54, "M0 21Q4 -1 26 -1Q54 -1 54 31V69Q54 101 26 101Q3 101 0 79M54 49H16"],
        "\u042E": [89, "M0 0V100M0 49H32M32 31Q32 -1 60 -1Q89 -1 89 31V69Q89 101 60 101Q32 101 32 69Z"],
        "0": [54, "M0 28Q0 -1 27 -1Q54 -1 54 28V72Q54 101 27 101Q0 101 0 72Z"],
        "1": [26, "M0 22L24 0V100"],
        "2": [48, "M0 22Q2 -1 24 -1Q48 -1 48 22Q48 35 33 55L0 98V100H48"],
        "3": [49, "M0 0H47L18 43H24Q49 43 49 72Q49 101 23 101Q3 101 0 81"],
        "4": [55, "M34 0L0 70H55M42 35V100"],
        "5": [49, "M47 0H4L1 46Q14 39 24 39Q49 39 49 70Q49 101 24 101Q4 101 0 82"],
        "6": [50, "M41 0L7 53Q0 65 0 74Q0 101 25 101Q50 101 50 74Q50 47 25 47Q13 47 7 53"],
        "7": [50, "M0 0H50L13 100"],
        "8": [50, "M25 47Q2 47 2 23Q2 -1 25 -1Q48 -1 48 23Q48 47 25 47Q0 47 0 74Q0 101 25 101Q50 101 50 74Q50 47 25 47"],
        "9": [50, "M9 100L43 47Q50 35 50 26Q50 -1 25 -1Q0 -1 0 26Q0 53 25 53Q37 53 43 47"],
        "_": [55, "M0 108H55"]
      };
      const same = { A: "\u0410", B: "\u0412", C: "\u0421", E: "\u0415", H: "\u041D", M: "\u041C", O: "\u041E", P: "\u0420", T: "\u0422", X: "\u0425" };
      for (const [to, from] of Object.entries(same)) glyphs[to] = glyphs[from];
      Object.assign(glyphs, {
        D: [54, "M0 0H22Q54 0 54 34V66Q54 100 22 100H0Z"],
        F: [44, "M44 0H0V100M0 49H38"],
        G: [55, "M54 21Q50 -1 28 -1Q0 -1 0 31V69Q0 101 28 101Q55 101 55 71V54H32"],
        I: [3, "M1.5 0V100"],
        J: [41, "M41 0V73Q41 101 18 101Q6 101 0 90"],
        K: [54, "M0 0V100M0 61L51 0M17 41L54 100"],
        L: [44, "M0 0V100H44"],
        N: [54, "M0 100V0L54 100V0"],
        Q: [61, glyphs.O[1] + "M34 79L61 110"],
        R: [53, glyphs.P[1] + "M26 56L53 100"],
        S: [49, "M47 20Q44 -1 24 -1Q0 -1 0 22C0 52 49 48 49 77Q49 101 24 101Q2 101 0 80"],
        U: [54, "M0 0V71Q0 101 27 101Q54 101 54 71V0"],
        V: [56, "M0 0L28 100L56 0"],
        W: [82, "M0 0L20 100L41 18L62 100L82 0"],
        Y: [56, "M0 0L28 55L56 0M28 55V100"],
        Z: [51, "M0 0H51L0 100H51"],
        "\u2019": [10, "M8 0L1 22"],
        "-": [32, "M0 56H32"],
        "\xBF": [45, "M45 79Q42 101 22 101Q0 101 0 79Q0 67 13 52Q24 40 24 27M24 8V0"]
      });
      for (const c of "\xC1\xC9\xCD\xDA\xC0\xC8\xCA\xC3") {
        const [w2, path] = glyphs[c.normalize("NFD")[0]], x = w2 / 2;
        const accent = c === "\xCA" ? "M6 -9L22 -24L38 -9" : c === "\xC3" ? "M9 -12c11 -22 27 16 38 -7" : "\xC0\xC8".includes(c) ? "M" + (x + 6) + " -10l-13 -16" : "M" + (x - 6) + " -10l13 -16";
        glyphs[c] = [w2, path + accent];
      }
      const layout = rows.map((row) => Array.from(row, (c) => glyphs[c]));
      if (overlay && layout.some((line) => line.includes(void 0))) return 0;
      const measure = (line, gap) => line.reduce((n, [dx]) => n + dx + gap, -gap);
      const tracking = Math.min(24, ...layout.map((line) => (ink.canvas.width - 172 - measure(line, 0)) / Math.max(line.length - 1, 1)));
      if (overlay && tracking < 7) return 0;
      const step = 151, paths = new Path2D();
      let span = 0;
      for (let j = 0; j < rows.length; j++) {
        const line = layout[j], w2 = measure(line, tracking);
        const y = ink.canvas.height * 0.5 - 50 + step * (j - (rows.length - 1) * 0.5);
        let x = (ink.canvas.width - w2) * 0.5;
        span = Math.max(span, w2);
        for (const [dx, d] of line) {
          if (d) paths.addPath(new Path2D(d), new DOMMatrix().translate(x, y));
          x += dx + tracking;
        }
      }
      ink.save();
      if (!overlay) {
        ink.fillStyle = "#000";
        ink.fillRect(0, 0, ink.canvas.width, ink.canvas.height);
      }
      ink.strokeStyle = "white";
      ink.lineCap = "butt";
      ink.lineJoin = "bevel";
      ink.lineWidth = 5.1;
      ink.shadowColor = "rgba(255,255,255,.55)";
      ink.shadowBlur = 28;
      ink.stroke(paths);
      ink.shadowColor = "rgba(255,255,255,.54)";
      ink.shadowBlur = 8;
      ink.stroke(paths);
      ink.restore();
      return span;
    }
    function lanternHasScript(ink, code) {
      const height = (ch) => {
        const m = ink.measureText(ch);
        return m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      };
      if (code === "ar") return height("\u0627") > height("\u0640") * 1.6;
      return height("\u68EE") > height("\u4E00") * 1.6 && (code !== "ja" || height("\u306F") > height("\u30FC") * 1.6);
    }
    function lanternMask(row) {
      const data = lanternMaskData(row);
      if (!data) return null;
      const [w2, h2, runs] = data;
      const canvas = document.createElement("canvas");
      canvas.width = w2;
      canvas.height = h2;
      const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(w2, h2);
      const bytes = atob(runs);
      pixels.data.fill(255);
      let p = 3;
      for (let i = 0; i < bytes.length; i++) {
        const byte = bytes.charCodeAt(i), alpha = (byte >> 6) * 85;
        for (let j = 0; j <= (byte & 63); j++, p += 4) pixels.data[p] = alpha;
      }
      ctx.putImageData(pixels, 0, 0);
      return canvas;
    }
    function drawLanternScript(ink, rows, code) {
      const fonts = {
        ar: '300 136px "SF Arabic","Geeza Pro","Segoe UI","Noto Sans Arabic",Tahoma,sans-serif',
        ja: '300 116px "Hiragino Sans","Yu Gothic Light","Yu Gothic","Noto Sans CJK JP","Meiryo",sans-serif',
        zh: '300 116px "PingFang SC","Microsoft YaHei Light","Microsoft YaHei","Noto Sans CJK SC","Hiragino Sans GB",sans-serif'
      };
      const { width: w2, height: h2 } = ink.canvas;
      ink.canvas.lang = code === "zh" ? "zh-Hans" : code;
      ink.save();
      ink.fillStyle = "black";
      ink.fillRect(0, 0, w2, h2);
      ink.font = fonts[code];
      ink.direction = code === "ar" ? "rtl" : "ltr";
      ink.textAlign = "center";
      ink.textBaseline = "alphabetic";
      if ("letterSpacing" in ink) ink.letterSpacing = code === "ar" ? "0px" : "8px";
      const masks = lanternHasScript(ink, code) ? null : rows.map(lanternMask);
      const metrics = rows.map((row, j) => {
        const mask = masks?.[j];
        if (!mask) return ink.measureText(row);
        return {
          actualBoundingBoxLeft: mask.width,
          actualBoundingBoxRight: mask.width,
          actualBoundingBoxAscent: mask.height,
          actualBoundingBoxDescent: mask.height
        };
      });
      const span = Math.max(...metrics.map((m) => m.actualBoundingBoxLeft + m.actualBoundingBoxRight));
      const height = Math.max(...metrics.map((m) => m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
      const scale = Math.min(1, (w2 - 172) / span, 128 / height);
      ink.fillStyle = "white";
      ink.translate(w2 * 0.5, h2 * 0.5);
      ink.scale(scale, scale);
      rows.forEach((row, j) => {
        const m = metrics[j];
        const x = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) * 0.5;
        const y = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) * 0.5 + (j - (rows.length - 1) * 0.5) * (code === "ar" ? 169 : 151);
        const mask = masks?.[j];
        const paint = mask ? () => ink.drawImage(mask, x - mask.width, y - mask.height, mask.width * 2, mask.height * 2) : () => ink.fillText(row, x, y);
        ink.shadowColor = "rgba(255,255,255,.55)";
        ink.shadowBlur = 28;
        paint();
        ink.shadowColor = "rgba(255,255,255,.54)";
        ink.shadowBlur = 8;
        paint();
      });
      ink.restore();
      return span * scale;
    }
    function drawPersonalLantern(ink, name, line, code) {
      const nickname = name.toUpperCase().normalize("NFC");
      const { width: w2, height: h2 } = ink.canvas;
      const lower = ["", line];
      const span = ["ar", "ja", "zh"].includes(code) ? drawLanternScript(ink, lower, code) : drawLanternLinework(ink, lower);
      ink.save();
      ink.globalCompositeOperation = "multiply";
      ink.fillStyle = "#f00";
      ink.fillRect(0, 0, w2, h2);
      ink.globalCompositeOperation = "lighter";
      let top = drawLanternLinework(ink, [nickname, ""], true);
      if (!top) {
        const first = nickname.match(/\p{Letter}/u)?.[0] || "";
        const rtl = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u.test(first);
        const east = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(nickname);
        ink.canvas.lang = east ? code === "zh" ? "zh-Hans" : code === "ja" ? "ja" : "" : rtl ? "" : code;
        ink.direction = rtl ? "rtl" : "ltr";
        ink.font = east ? "300 116px sans-serif" : '300 137px "Helvetica Neue","Segoe UI",sans-serif';
        ink.textAlign = "center";
        ink.textBaseline = "alphabetic";
        if ("letterSpacing" in ink) ink.letterSpacing = east ? "8px" : "0px";
        const b = ink.measureText(nickname);
        const width = b.actualBoundingBoxLeft + b.actualBoundingBoxRight;
        const height = b.actualBoundingBoxAscent + b.actualBoundingBoxDescent;
        const scale = Math.min(1, (w2 - 172) / Math.max(1, width), 116 / Math.max(1, height));
        ink.translate(w2 * 0.5, h2 * 0.5 - (code === "ar" ? 84.5 : 75.5));
        ink.scale(scale, scale);
        const x = (b.actualBoundingBoxLeft - b.actualBoundingBoxRight) * 0.5;
        const y = (b.actualBoundingBoxAscent - b.actualBoundingBoxDescent) * 0.5;
        ink.fillStyle = "white";
        ink.shadowColor = "rgba(255,255,255,.55)";
        ink.shadowBlur = 28;
        ink.fillText(nickname, x, y);
        ink.shadowBlur = 8;
        ink.fillText(nickname, x, y);
        top = width * scale;
      }
      ink.restore();
      return { width: Math.max(span, top), top };
    }
    const inscriptionMetres = [1e4, 11500, 14500, 14800, 15300, 20300, 26300, 63500];
    function createLanternWords(T2, world2) {
      if (!lastLantern) return () => {
      };
      const stations = inscriptionMetres;
      const words = {
        ru: [
          ["\u042F \u0422\u041E\u0416\u0415 \u0418\u0421\u041A\u0410\u041B", "\u041A\u041E\u041D\u0415\u0426 \u0414\u041E\u0420\u041E\u0413\u0418."],
          ["\u0414\u0423\u041C\u0410\u041B, \u041E\u041D \u0417\u0410 \u041B\u0415\u0421\u041E\u041C."],
          ["\u041F\u041E\u0422\u041E\u041C \u2014", "\u0417\u0410 \u041F\u041E\u0421\u041B\u0415\u0414\u041D\u0418\u041C \u0424\u041E\u041D\u0410\u0420\u0401\u041C."],
          ["\u042F \u0414\u041E \u041D\u0415\u0413\u041E \u0414\u041E\u0415\u0425\u0410\u041B."],
          ["\u0414\u041E\u0420\u041E\u0413\u0410 \u0428\u041B\u0410 \u0414\u0410\u041B\u042C\u0428\u0415."],
          ["\u0425\u041E\u0427\u0415\u0428\u042C, \u041F\u041E\u041A\u0410\u0416\u0423?"],
          ["\u0421\u0415\u0420\u042C\u0401\u0417\u041D\u041E,", "\u0422\u0410\u041C \u041D\u0418\u0427\u0415\u0413\u041E \u041D\u0415\u0422."],
          ["\u042F \u0416\u0415 \u0413\u041E\u0412\u041E\u0420\u0418\u041B.", "\u041E\u041D\u0410 \u0411\u0415\u0421\u041A\u041E\u041D\u0415\u0427\u041D\u0410."]
        ],
        en: [
          ["I WAS LOOKING FOR", "THE END OF THE ROAD, TOO."],
          ["I THOUGHT IT WAS", "BEYOND THE FOREST."],
          ["THEN \u2014 BEYOND", "THE LAST STREETLIGHT."],
          ["I DROVE THAT FAR."],
          ["THE ROAD KEPT GOING."],
          ["WANT ME TO SHOW YOU?"],
          ["SERIOUSLY,", "THERE\u2019S NOTHING THERE."],
          ["I TOLD YOU.", "IT NEVER ENDS."]
        ],
        de: [
          ["AUCH ICH SUCHTE", "DAS ENDE DER STRASSE."],
          ["ICH DACHTE, ES LIEGT", "HINTER DEM WALD."],
          ["DANN \u2014 HINTER", "DER LETZTEN LATERNE."],
          ["ICH FUHR BIS ZU IHR."],
          ["DIE STRASSE GING WEITER."],
          ["SOLL ICH\u2019S DIR ZEIGEN?"],
          ["IM ERNST.", "DA IST NICHTS."],
          ["ICH HAB\u2019S DIR GESAGT.", "SIE HAT KEIN ENDE."]
        ],
        fr: [
          ["MOI AUSSI, J\u2019AI CHERCH\xC9", "LE BOUT DE LA ROUTE."],
          ["JE LE CROYAIS", "AU-DEL\xC0 DE LA FOR\xCAT."],
          ["PUIS \u2014 APR\xC8S", "LE DERNIER LAMPADAIRE."],
          ["J\u2019AI ROUL\xC9 JUSQUE-L\xC0."],
          ["LA ROUTE CONTINUAIT."],
          ["JE TE MONTRE ?"],
          ["JE T\u2019ASSURE,", "IL N\u2019Y A RIEN L\xC0-BAS."],
          ["JE TE L\u2019AVAIS DIT.", "ELLE N\u2019A PAS DE FIN."]
        ],
        es: [
          ["YO TAMBI\xC9N BUSQU\xC9", "EL FINAL DE LA CARRETERA."],
          ["CRE\xCD QUE ESTABA", "AL OTRO LADO DEL BOSQUE."],
          ["LUEGO \u2014 M\xC1S ALL\xC1", "DE LA \xDALTIMA FAROLA."],
          ["LLEGU\xC9 HASTA ALL\xCD."],
          ["LA CARRETERA SEGU\xCDA."],
          ["\xBFTE LO MUESTRO?"],
          ["EN SERIO,", "AH\xCD NO HAY NADA."],
          ["YA TE LO DIJE.", "NO TIENE FIN."]
        ],
        pt: [
          ["EU TAMB\xC9M PROCUREI", "O FIM DA ESTRADA."],
          ["ACHEI QUE FOSSE", "DEPOIS DA FLORESTA."],
          ["ENT\xC3O \u2014 AL\xC9M", "DO \xDALTIMO POSTE DE LUZ."],
          ["FUI AT\xC9 L\xC1."],
          ["A ESTRADA CONTINUAVA."],
          ["QUER QUE EU TE MOSTRE?"],
          ["\xC9 S\xC9RIO.", "N\xC3O TEM NADA L\xC1."],
          ["EU TE DISSE.", "ELA N\xC3O TEM FIM."]
        ],
        ar: [
          ["\u0628\u062D\u062B\u062A \u0623\u0646\u0627 \u0623\u064A\u0636\u064B\u0627", "\u0639\u0646 \u0646\u0647\u0627\u064A\u0629 \u0647\u0630\u0627 \u0627\u0644\u0637\u0631\u064A\u0642."],
          ["\u0638\u0646\u0646\u062A\u0647\u0627 \u0648\u0631\u0627\u0621 \u0627\u0644\u063A\u0627\u0628\u0629."],
          ["\u062B\u0645 \u0638\u0646\u0646\u062A\u0647\u0627 \u0648\u0631\u0627\u0621", "\u0622\u062E\u0631 \u0645\u0635\u0628\u0627\u062D \u0639\u0644\u0649 \u0627\u0644\u0637\u0631\u064A\u0642."],
          ["\u0648\u0635\u0644\u062A \u0625\u0644\u0649 \u0630\u0644\u0643 \u0627\u0644\u0645\u0635\u0628\u0627\u062D."],
          ["\u0644\u0643\u0646\u0651 \u0627\u0644\u0637\u0631\u064A\u0642 \u0627\u0645\u062A\u062F\u0651 \u0623\u0645\u0627\u0645\u064A."],
          ["\u0623\u062A\u0631\u064A\u062F \u0623\u0646 \u0623\u0631\u064A\u0643\u061F"],
          ["\u0623\u0646\u0627 \u062C\u0627\u062F\u0651.", "\u0644\u0627 \u0634\u064A\u0621 \u0647\u0646\u0627\u0643."],
          ["\u0642\u0644\u062A \u0644\u0643.", "\u0647\u0630\u0627 \u0627\u0644\u0637\u0631\u064A\u0642 \u0644\u0627 \u064A\u0646\u062A\u0647\u064A."]
        ],
        ja: [
          ["\u50D5\u3082\u3053\u306E\u9053\u306E\u7D42\u308F\u308A\u3092", "\u63A2\u3057\u3066\u3044\u305F\u3002"],
          ["\u68EE\u306E\u5411\u3053\u3046\u3060\u3068\u601D\u3063\u305F\u3002"],
          ["\u6B21\u306F\u3001\u6700\u5F8C\u306E\u8857\u706F\u306E", "\u5411\u3053\u3046\u3060\u3068\u3002"],
          ["\u305D\u306E\u8857\u706F\u307E\u3067\u8D70\u3063\u305F\u3002"],
          ["\u9053\u306F\u307E\u3060\u7D9A\u3044\u3066\u3044\u305F\u3002"],
          ["\u898B\u305B\u3088\u3046\u304B\uFF1F"],
          ["\u672C\u5F53\u306B\u3001", "\u305D\u306E\u5148\u306B\u306F\u4F55\u3082\u306A\u3044\u3002"],
          ["\u8A00\u3063\u305F\u3060\u308D\u3046\u3002", "\u3053\u306E\u9053\u306B\u7D42\u308F\u308A\u306F\u306A\u3044\u3002"]
        ],
        zh: [
          ["\u6211\u4E5F\u66FE\u5BFB\u627E\u8FC7", "\u8FD9\u6761\u8DEF\u7684\u5C3D\u5934\u3002"],
          ["\u6211\u4EE5\u4E3A\u5C31\u5728\u68EE\u6797\u90A3\u5934\u3002"],
          ["\u540E\u6765\u53C8\u4EE5\u4E3A\uFF0C", "\u5728\u6700\u540E\u4E00\u76CF\u8DEF\u706F\u7684\u90A3\u5934\u3002"],
          ["\u6211\u5F00\u5230\u4E86\u90A3\u76CF\u706F\u4E0B\u3002"],
          ["\u53EF\u8DEF\u8FD8\u5728\u5F80\u524D\u5EF6\u4F38\u3002"],
          ["\u8981\u6211\u5E26\u4F60\u53BB\u770B\u770B\u5417\uFF1F"],
          ["\u8BF4\u771F\u7684\uFF0C", "\u90A3\u91CC\u4EC0\u4E48\u90FD\u6CA1\u6709\u3002"],
          ["\u6211\u8BF4\u8FC7\u7684\u3002", "\u8FD9\u6761\u8DEF\u6CA1\u6709\u5C3D\u5934\u3002"]
        ]
      };
      const reach = 105, hold = 10, dissolve = 3.35, behind = 18;
      const source = lightUniforms.wordCenter.value, axis = lightUniforms.wordAxis.value;
      let fullSpan = 0, firstSpan = 0, rise = 0;
      const seen = new Float64Array(stations.length).fill(-1);
      let lo = -Infinity, hi = stations[0] - reach, active = -1, lettering;
      const warning = 6, delay = 2;
      let panel, canvas, ink, texture, addressee = "", replay = null;
      const nameAt = (i) => i === warning ? (replay ? replay.name : driverBook.name) || "" : "";
      const language = () => replay?.language ?? langCode();
      function prepare(camera) {
        canvas = document.createElement("canvas");
        canvas.width = 1920;
        canvas.height = 688;
        ink = canvas.getContext("2d", { alpha: false });
        texture = new T2.CanvasTexture(canvas);
        const material = new T2.ShaderMaterial({
          uniforms: { mask: { value: texture }, amount: { value: 0 }, vapor: { value: 0 }, reply: { value: 1 }, veil: { value: 0 }, drift: { value: 0 }, nearInk: { value: 0 } },
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          fog: false,
          blending: T2.CustomBlending,
          blendSrc: T2.OneFactor,
          blendDst: T2.OneFactor,
          blendSrcAlpha: T2.ZeroFactor,
          blendDstAlpha: T2.OneFactor,
          vertexShader: `
       varying vec2 uv0;
       void main(){
         uv0=uv;
         gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
       }`,
          fragmentShader: `
       uniform sampler2D mask;
       uniform float amount,vapor,reply,veil,drift,nearInk;
       varying vec2 uv0;
       float noiseHash(vec2 q){
         vec3 p=fract(q.xyx*vec3(.1031,.103,.0973));
         p+=dot(p,p.yzx+33.33);
         return fract((p.x+p.y)*p.z);
       }
       float field(vec2 q){
         vec2 cell=floor(q),p=fract(q);
         p=p*p*(3.-2.*p);
         return mix(mix(noiseHash(cell),noiseHash(cell+vec2(1.,0.)),p.x),
           mix(noiseHash(cell+vec2(0.,1.)),noiseHash(cell+vec2(1.)),p.x),p.y);
       }
       void main(){
         float t=vapor;
         vec2 p=uv0;
         // Refraction belongs to the strokes alone. Coordinates are local to
         // the inscription; neither camera motion nor the HUD drives them.
         if(nearInk>0.){
           vec2 cell=(p-.5)*vec2(19.2,6.88);
           vec2 flow=vec2(.19,-.43)*drift;
           vec2 n=vec2(field(cell*vec2(1.3,2.1)+flow),
                       field(cell*vec2(1.65,.84)+flow.yx+4.1))-.5;
           vec2 wave=sin(vec2(5.2*cell.y,3.8*cell.x)+vec2(1.25,-1.05)*drift+2.6*n);
           p+=(n*.115+wave*.015)*nearInk/vec2(19.2,6.88);
         }
         float opacity=1.;
         float level=0.;
         if(t>0.){
           // Advect bright strokes upwards at different speeds. Low frequency
           // curl gives each stroke a tail, fine eddies break up its edges.
           vec2 q=p*vec2(19.2,6.88);
           float plume=field(q*vec2(1.35,.46)-vec2(.21,1.8)*t);
           float swirl=field(q*vec2(2.6,.93)-vec2(-.8,2.4)*t);
           float fine=field(q*vec2(6.6,2.2)-vec2(.2,4.2)*t);
           float age=t*(.35+.98*plume+.42*swirl);
           float side=t*(.36+1.4*(swirl-.5)+.6*(fine-.5));
           p-=vec2(side/19.2,age*(.48+1.38*t)/6.88);
           opacity=(1.-smoothstep(.2,1.,t))*(1.-smoothstep(.35,1.2,age+.5*t*fine));
           float blur=1.+t*2.7;
           vec2 trail=vec2(.002*side,.026*age);
           level=.48*texture2D(mask,p,blur-1.).r+.31*texture2D(mask,p+trail,blur-.45).r+
                 .21*texture2D(mask,p+2.*trail,blur).r;
         }else{
           // In the distance the strokes blend into a low-frequency glow.
           vec2 lines=texture2D(mask,p,veil*2.35).rg;
           level=mix(lines.g,lines.r,reply);
         }
         vec3 red=vec3(1.,.006,.015)+vec3(0.,.026,.03)*level;
         gl_FragColor=vec4(red*level*amount*opacity,0.);
       }`
        });
        panel = new T2.Mesh(new T2.PlaneGeometry(1, 1), material);
        panel.name = "\u0421\u043B\u043E\u0432\u0430 \u0432 \u0442\u0443\u043C\u0430\u043D\u0435";
        panel.renderOrder = 8;
        panel.layers.set(27);
        camera.layers.enable(27);
      }
      function show(i, camera) {
        if (!panel) prepare(camera);
        lettering = language();
        addressee = nameAt(i);
        const rows = (words[lettering] || words.en)[i];
        const personal = addressee ? drawPersonalLantern(ink, addressee, rows[1], lettering) : null;
        const width = personal ? personal.width : lettering === "ja" || lettering === "zh" || lettering === "ar" ? drawLanternScript(ink, rows, lettering) : drawLanternLinework(ink, rows);
        const s = roadStation(stations[i]);
        const size = Math.min(0.0106, 13.3 / width);
        panel.position.set(roadX(s), roadLevel(s) + 2.46 + (rows.length === 2 ? 0.52 : 0), -s);
        panel.rotation.y = -Math.atan(roadSlope(s));
        const glyphSize = size * 0.45;
        panel.scale.set(canvas.width * glyphSize, canvas.height * glyphSize, 1);
        fullSpan = Math.max(0.65, width * size * 0.48);
        firstSpan = personal ? Math.max(0.65, personal.top * size * 0.48) : fullSpan;
        rise = personal ? size * (lettering === "ar" ? 84.5 : 75.5) : 0;
        axis.set(Math.cos(panel.rotation.y), 0, -Math.sin(panel.rotation.y), fullSpan);
        panel.matrixAutoUpdate = false;
        panel.updateMatrix();
        texture.needsUpdate = true;
        if (!panel.parent) world2.add(panel);
      }
      function update(st, camera) {
        const m = st.distance ?? trackDistance(st.s);
        source.w = 0;
        if (m < lo || m >= hi) {
          let i = 0;
          while (i < stations.length && m >= stations[i] + behind) i++;
          const next = i < stations.length ? stations[i] : Infinity;
          if (m < next - reach) {
            lo = i ? stations[i - 1] + behind : -Infinity;
            hi = next - reach;
            if (panel?.parent) world2.remove(panel);
            active = -1;
          } else {
            lo = next - reach;
            hi = next + behind;
            active = i;
            show(i, camera);
          }
        }
        if (active < 0) return;
        const until = stations[active] - m;
        if (lettering !== language() || addressee !== nameAt(active)) show(active, camera);
        const sight = addressee ? Math.max(70, Math.min(96, 2 * st.speed + 12)) : 78;
        if (seen[active] < 0 && until <= sight) seen[active] = st.t;
        const elapsed = seen[active] < 0 ? -1 : st.t - seen[active];
        const age = Math.max(0, elapsed - hold);
        if (age >= dissolve) {
          if (panel.parent) world2.remove(panel);
          return;
        }
        const reply = addressee ? smoothEdge(delay, delay + 0.42, elapsed) : 1;
        const veil = smoothEdge(35, 76, until);
        const fade = smoothEdge(0, 2, until) * (1 - smoothEdge(43, 81, until));
        const u2 = panel.material.uniforms;
        u2.reply.value = reply;
        u2.veil.value = veil;
        const farInk = smoothEdge(17, 54, until);
        u2.amount.value = fade * (1.72 + 0.015 * Math.max(0, until)) * (1 + 1.65 * farInk);
        u2.nearInk.value = (1 - smoothEdge(6, 23, until)) * (1 - smoothEdge(0, 0.35, age / dissolve));
        u2.drift.value = Math.max(0, elapsed);
        u2.vapor.value = age / dissolve;
        const power = smoothEdge(-behind, -6, until) * (1 - smoothEdge(86, reach, until)) * (1 - smoothEdge(0, 0.94, age / dissolve)) * (addressee ? 0.56 + 0.44 * reply : 1);
        axis.w = firstSpan + (fullSpan - firstSpan) * reply;
        source.set(panel.position.x, panel.position.y + rise * (1 - reply), panel.position.z, power);
        panel.visible = until > 0;
      }
      function clearPanel() {
        source.w = 0;
        if (panel?.parent) world2.remove(panel);
        lo = -Infinity;
        hi = stations[0] - reach;
        active = -1;
      }
      update.playback = (view) => {
        replay = view;
      };
      update.reset = () => {
        clearPanel();
        seen.fill(-1);
      };
      update.checkpoint = () => {
        const snapshot = seen.slice();
        return () => {
          clearPanel();
          seen.set(snapshot);
        };
      };
      return update;
    }
    function lanternMaskData(text) {
      switch (text) {
        case "\u50D5\u3082\u3053\u306E\u9053\u306E\u7D42\u308F\u308A\u3092":
          return [576, 51, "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"];
        case "\u63A2\u3057\u3066\u3044\u305F\u3002":
          return [308, 50, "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"];
        case "\u68EE\u306E\u5411\u3053\u3046\u3060\u3068\u601D\u3063\u305F\u3002":
          return [603, 51, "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"];
        case "\u6B21\u306F\u3001\u6700\u5F8C\u306E\u8857\u706F\u306E":
          return [517, 51, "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"];
        case "\u5411\u3053\u3046\u3060\u3068\u3002":
          return [305, 50, "EYDAgEA/PzxAgD8tgMI/PzuAwYA/LMKAPz8iQIBBFEDCQB5BPwlAwkA/J0E4QMJADoDAQAKAwkAbQMJAPwiAwYA/J0DCgEE0gMJADYDBgAOAwYAbQMJAPwdAwkA/J4DGgUEvgMIOQMKAAkDCQBvCgD8HgMI/KIDMg0QkgMGAD0DCQAKAwhuAwYA/B8KALYDAgkMMQoHAgB9AgdFAI8KAEIDCA8KAGoDCPwZAwi6A2oAjQYHMJMKAEcKAAkDCGkDCQDaOw5gVgNqAKEKDw4AjQMJAEUDCQALAgEAbwkA2gOmAFUGCzoDGQDJBI0DCQAZBCYDBgCHCgDaA6YAeSAGAxEA/GkDCA0GAwYAJQMJAIIDCNoDBgGOAwYAnQMRAPxKBR4DCgccKgMBAIUDCQDWAwYAjgMGAJUCAw4A/FNaAL0DCQDWAwYAjgMGAJIDEQD8V0oFBMcKAEEEigMGAI4DBgCJAxIA/F4jDgEI3gMIOQIDBIoDBgCOAwYAixEA/IUDCO0DCQApAgMRAIYDBgCOAwYAiQMGAMUOFQiSAwYA8wkAHQIDHgCGAwYAjgMGAI0ErQYLPgEAhwoAOQolAH4DBgARAgMiAQSGAwYAHUweAwYA/DEGB14AfQMJACEGBzkAfgMICQIDHgEAlgMGABkDSgAeAwYA/CYDQhsaAHkDCQAZA00AfQMKBx4BAKIDBgAZA0oAHgMGAPwmAyYFCCkCAw4AdgMIIyInAQCCAyIBAK4DBgAZAwo3BgAeAwYA/CUDEgUESQMOAHMKACMKBQS1AxoBALoDBgAZAwgxAwYAHgMGAPwlAwYBAGEDDQBvCQAhBMEDGgEAwgMGAB8IMgMGAB4DBgBhAMEAcgMKAGkDCQDqAxYAzgMGAB8IMQMGAB4DBgBeAwIA/DsKAGoDCOUDFQDWAwYAHwgxAwYAHgMGAFoDCgD8NgMIawoA4gMSAN4DBgAfCDEDBgAeAwYAVgMKAPw6AwhlAwkA3gMOAQDiAwYAHwgxAwYAHgMGAFEDCgD8PgMIZQMI3gMOAOoDBgAfCDEDBgAeAwYATQMM/EIDCGYDBgDZAw0A7gMGAB8IMQMGAB4DBgBOAwkA/EIDCGcJACkApQMNAPIDBgAfCDEDBgAeAwYASQMKAPxHCgBhAwkAJQMGAJ4DCgD2AwYAHwgxAwYAHgMGAEkDCPxFAwkAYgMIJQMMnwz6AwYAHwozCgAeAwYASgMGAPxHDGEDCgAmAwkAmQMJANEMFgMGAB9KAB4DBgBJAwYA/EIDCgBhAwkAIQMJAJ0DCQDFAgMSAQAOAwYAH0oAHgMGAEkDBgD8PQMNAGIDCCYDBgCiAwjGAyIACgMGABkDCQAtDB4DBgBJAwj8OQMOAGEDCgAnCQCiAwkAvgMOCw4ABgMGABkDCGIDBgBJAwoA/DEDDgBmAwkAJwkAoQMJALkDCgEADgMKAAIDBgAZAwhiAwYATw0A/CkDEQBnCgAlAwkAoQMKALoDBgAZAwkCAwYAGQMIYgMGAE4DDgEAYQIAsgMRAGUDCQArCgCnDQCxAwgiAwUCAwYAHQhiAwYAUgMSAQRBBgcIqgMVAGsMLgMJAKEDDgCtAwYAIQMGBwYAjgMGAFYDIi8lAJkCAxYAbQMKAC0DDQBBAgBWAxIBAFEGBD0DBQAhAwYHBgCOAwYAWQIDcQCRAgMZAHIDCQAyAw4FAB0KBwkAVgMaCSoPFD0DBgAhAwYHBgCOAwYAYQIHWgUAhQIHHgB1AwoAOgMiBykAWQN0PQMGACEDBgcGAI4DBgBxBjkIhQIHKgEAegMJAD4DUQBhAgNpAD8JAB8JAgMGAGUCBRsKAPxPJgEAgQMMSQIDMgkEcQYLKhEMRgMJABYDCAIDBgBlAy0A/E4DFgEAjQMJAFkg/D8OAQAFAw0AAgMGAGss/FcCBQShAgD8wQMpAAcMaQIk/Pz85gMdAAkM/Pz8/IECBwYBABA=="];
        case "\u305D\u306E\u8857\u706F\u307E\u3067\u8D70\u3063\u305F\u3002":
          return [544, 51, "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"];
        case "\u9053\u306F\u307E\u3060\u7D9A\u3044\u3066\u3044\u305F\u3002":
          return [544, 51, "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"];
        case "\u898B\u305B\u3088\u3046\u304B\uFF1F":
          return [331, 49, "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"];
        case "\u672C\u5F53\u306B\u3001":
          return [190, 51, "FkCAQTbCgD8+gMI2gMGAPz6AwjaAwYA/PoDCJkAOgMGADoBAFkDAgUA/EYDBgCRAwUANgMGADUDBgBWAwkA/EUDBgCTDDYDBgA2AwhXDPxJAwYAkQMKADIDBgAxAwoAVwoA/EkDBgCWAwkALgMGADIDCFUDCQD8SQMGAJoDCQAqAwYALQMKAFYDCPxNAwYAmQMKACoDBgAuAwhaAwYAHQRBCgMCAHcGTwpTAQBBAwkAJgMGACkDCgBbCgAeAwozGgB3uQBGAwgmAwYAKgMIWQMJAB4DWgB3uQBFAwoAIgMGACUDCQBZAwkAHgNSBQB2DT8WAUYFAEoDCQAeAwYAIQMKAF4DCCUKMQjVAxYAowoAHgMGACIDCQBeAwj8Sx0AngMJABoDBgAeAwkAYgMGAPxGAwYDBgMGAKMKABoDBgAZAwoAZwoA/EEDBgEDBgcFAJ4DBgAaAwYAFQMMawkA/EIDBQcGAQMIogEAHgMGABYDCQBlAwkA/D0DCAEDBgACAwYAxgMGABkDAQBpAwkA/D8JAAEDBgABAwkAwgMGAJEDCPw+AwYABQMGAAYDCHECAUYDBgFCAEkDCPw5AwkABQMGAAsKAG4DoEoDBgD8NQMKAAkDBgAJAwkAagOgSgMGAPw2AwgNAwYADgMJAGUDApMISgMGADYE8gMJAA0DBgASAwkA+QMISgMGADIDCOoDCgARAwYAEQMM+QMISgMGAC0DCgDlAwoAFQMGABUDCgD1AwhKAwYALwzlAwwZAwYAGgMKAPEDCEoDBgAqAwkA4QMNABkDBgAeAwoA7QMISgMGACUDCgDhAw0AHQMGACIDCgDpAwhKAwYACgUADQMI4QMNACEDBgAmAwoA5QMISgMGAAUDBgAOAwYA3QMOACUDBgAqAw0ATZMISgMGAAYDBQAPCQDZAw4AKQMGAC4DDQBKA5hKAwYABwgNAwkA1gMOAC0DBgAyAw4ARgOYSgMGAAEDBgANAwkA0gMOAAUCASIDBgEmAQAGAxEAPgMCiwhKAwYAAgMFABMJAMkDEgAKA2EACgMSAMkDCEkDBgADCBcKAJIEKgMRAA4DYQANAxUAwQMISQMGAQMGABYDCgCKAwYAIgMRABEDAicKJwEAEQMSAMEDCEkDBgcFABUDDgBKAQAtAw4AIgMGAEUDBgBKAwYAxQMISQMKAwQeAxIBBCUGBwYAMQMQIgRJAwYATQIAyQMITxIAIQMiEyQ1AxBxAwYA/CEDCE8RACUCA1Q/DgBtAwYA/CEDCE4DDDECAz4FBD0DDgBpAwYA/CEDCE4DDEEKCRRZAw4AZQMGAImbCE0DCgDRAw0AYQMGAIukTQMKANUDDQBeAwYAi6RTCQDaAwxeAwYAiwaTCPxCAwoAWgMI/CEDCPxBAwkAWgMI/CEDCQD8QQMBAF0CBQD8IQIJAPxFAAQ=="];
        case "\u305D\u306E\u5148\u306B\u306F\u4F55\u3082\u306A\u3044\u3002":
          return [544, 51, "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"];
        case "\u8A00\u3063\u305F\u3060\u308D\u3046\u3002":
          return [369, 51, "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"];
        case "\u3053\u306E\u9053\u306B\u7D42\u308F\u308A\u306F\u306A\u3044\u3002":
          return [597, 51, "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"];
        case "\u6211\u4E5F\u66FE\u5BFB\u627E\u8FC7":
          return [344, 52, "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"];
        case "\u8FD9\u6761\u8DEF\u7684\u5C3D\u5934\u3002":
          return [371, 52, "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"];
        case "\u6211\u4EE5\u4E3A\u5C31\u5728\u68EE\u6797\u90A3\u5934\u3002":
          return [547, 52, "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"];
        case "\u540E\u6765\u53C8\u4EE5\u4E3A\uFF0C":
          return [306, 53, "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"];
        case "\u5728\u6700\u540E\u4E00\u76CF\u8DEF\u706F\u7684\u90A3\u5934\u3002":
          return [607, 52, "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"];
        case "\u6211\u5F00\u5230\u4E86\u90A3\u76CF\u706F\u4E0B\u3002":
          return [489, 52, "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"];
        case "\u53EF\u8DEF\u8FD8\u5728\u5F80\u524D\u5EF6\u4F38\u3002":
          return [488, 52, "PxdCPyiCQC1AD0CAQCZBgRFAwIBAPxpAwIBAD0I/PwFAwh1APwhAwkAsgMCAQAxAwiZAwkAQgMGAPwBBF4DCDoDBgD8/AYDBgByAwEA/B4DBgCxAwkANwkAmgMGAD0DCQD1AgMKAFsKADoDBgD8mQM9AB0DCQBuAwoAJXh3CgCyAwYAOgMImQMJADoDBgBZOE0GBxkAUQMJADoDBgCrwCkDPQAeAwYAcQMOAB4DeQBtAwkArQMJAD8JAJoDBgA1AwkAWgM0LQ4HKgEAVgMGAD4DBgCrwCkDPQAZAw4xAEIDCgAaA3kAbgMGALMKAEIDBgCZAwkAMwoAXgM0DgdOAQBjCQA+AwYAq8ApAwYAJgMFABoDQgBGAwwVAwIDQgMpAG8JAK4DCQBBAwkAmgMGAC4DBgBhAicMD0IFBGkDCEIDBgD8QgMGAEUDBgAmAwUAFQNGAEoDDQBPCQCdAwitAwoASgMGAF0/CS8KATRXCQAOAxoNAgMGAHoDBgBCAwYA/EIDBgBFAwYAJgMFABYDBgEvCQBOAwxJAwYAYj8OaQA/CgBNAwheA70ATgMGAEYDBgB1AwkADSwCAwYAASj8EgMGAEUDBgAmAwUAEgMJACkDBgBVAwxHCQBdA7w6AwkAUgUAXgO+AEkDCQBGAwYAdgMGABN1APwKAwYARQMGACYDBQANAw0AJQMJAFkDCQA9AwhhA7w2AwkAGn0AIQK7AQBKAwYASgMGAHEDCQATdQD8CgMGAEUDBgAmAwUACQMSACYDBgBiAwIAQgMGAGYxAgMKAQJpADIDCgAffQD8MQMJAEoDBgByAwYAFwonDicJAPwKAwYARQMGACYDBQAFAxkAHQMJAGUAQQMJAJ4DBgCmAwoAI30A/C0DCQBOAwYAbQMJABcIJgMGACYDBQD8CgMGAEUDBgAmAwUAAQMNBwkAFQMKALMNAJkDCQCiAwoAGgEAATYDCTj8LgMGAFIDBgBvCgAbCCYDBgAmAwUA/AoDBgBFAwYAJgMFBw0ABgMGABYDCLIDDQAFAwEAhwoAogMKABoDBgA1Awj8BgMFAE4DCQBSAwYAagMKABsIJgMGACYDBQD8CgMGAEUDBgAmAwUCAwkACQMKAA4DCQCtAxEAAgMJAH4DCQAxBGIDCgAfCgA1Awj8BgMFAEkDCgApCB4DBgBlAw4AGwgmAwYAJgMFAI5NACYDBgBFAwYBJwkAAwUAEgMJAAYDCgCyAxEAAQMMeQMKADMIYQMGAB4DCDkDCG0DRgBGAwUASwoALgMFABoDBgBmAw4AGwgmAwYAJgMFAIkDTgAmAwYARQM9AAEEGgMJAgMKALIDFQAFAwoAdgMIMQMIZwEAHQMJADkDCG4DSEYDBQBGAwkALgMFABoDBgBiAxIAGwgmAwYAJgMFAIkDTgAmAwYARQM9ACsaALEDCgcFAAoDCgBtAwkANwiOAwg9AwhuA0gVAggeAwUAQgMJADIDBQAaAwYAXQMWABsIJgMGACYDBQCJAwk2AwYAJgMGAEUCGw4QLQMSALEDCgADCQAOAwoAZQMKADsIiQMJAD0DCG4DBgAtAwgVAwYAHgMFAD0DCgA2AwUAGgMtADcKBwYAGwgmAwYAJgMFAIkDBgA1AwYAJgMGAGUDBQBHEQBXKC4DCQADCQASAwkAYgMJADsIhQMKAEEDCG4DBgAzCBUDBgAeAwUAPzEAEgMFABoDLQAyAwkCAwYAGwkmAwYBJgMFAIkDBgA1AwYAJgMGAGUDBgA9AxkATQMoKgMJAAcJABcNAFoDCQA/CIYDCEUDCG4DBgAzCBUDBgAeAwUAPzEAEgMFABoDLQAuAwoAAgMGABt1AIkDBgA1AwYAJgMGAGUDBQA6Aw4DDgBPKCYDCgALCQAVAwoAVQMKAEMIggMJAEUDCG4DBgAzCBUDBgAeAwUAPicJABIDBQAaAwYAUQMKAAYDBgAbdQCJAwYANQMGACYDBgBlAwUAMQIDDQABAxEAZwgiAwoADwkAGQMKAE0DDEcIfQMKAEkDCG4DBgAzCBUDBgAeAwUAZgMFABIDBQAaAwYATQMKAAoDBgAbCisKJwkAiQMGADUDBgAmAwYAZQMFAC4DEQAOAw4BAF8IHgMKABMJAB4DCQBLDQBBAwh5Aw0ASQMIbgMGADMIFQMGAB4DBQBmAwQWAwUAGgMGAE0DCA4DBgAbCCYDBgAmAwUAiQMGADUDBgAmAwYATQARAwUAJQMSABkDEgEAVwgaAwoAFwkAIwxHEQBHCHUDEQBJAwhuAwYALQMIFQMGAB4DBQBnCBYDBQAaAwYAUwUADgMGABsIJgMGACYDBQCJAwYANQMGACYDBgBLCA0DBQAdAxUAJgMSAQBPCBYDCgAbCQAhAwoAPxUAETMJMD0DFQBJAwhuAwovDBUDBgAeAwUAZwgWAwUAGgMGAFIBABIDBgAbCCYDBgAmAwUAiQMGADUDBgAmAwYASwgNAwYAFgMVADECAxYBAEMIDQMOAB8JACYDCQA2AxUADQNxADUDGQAZKAEDCSw+A0gVAwYAHgMFADkCAB0DBgAWAwUAGgMGAG4DBgAbCCYDBgAmAwUAiQMGADUDBgAmAwYASwgNAwUAEgMSAEECAxEAQwgJAw4AIwkAKgMIMgMKBwUADQNxADEDDQIDBQAVA3A6A0gVAwYAHgMFADYDBQAZAwYAFgMFABoDBgBuAwYAGwgmAwYAJgMFAIkDBgA1AwYAJgMGAEsIDQMGFQIDBgBRAgMGAEcIBQMOACcJACkDCgArDgACAwUADQIzCi8BAC4DDQACAwUAFQNwOgMGAC0DCBUDBgAeAwUANQMGABoDBQAWAwUAGgMGAG4DBgAbCCYDBgAmAwUAiQMGADUDBgAmAwYASwgNAx4BAgAJTAkASwgKAwUAKwkALgMFACEDDgAGAwUARwhhAw0ABgMFABUDbgA6AwYAMwgVAwYAHgMFADsJABYDBQAWAwUAGgMGAG4DBgAbCCYDBgAmAwUAiQMGADYDBgAmAwYASwgNAx4ADgNOAFcICQIBAC8JADIBACEDDgAKAwUAQQMIYQMGAA4DBQBJAwhuAwYAMwgVAwYAHgMFADoDBgAXCBoDBQAaAwYAbgMGABsIJgMGACYDBQCJAwYANQMGACYDBgBLCA0DBgEUDgNOAFcIRwkAXw4ADgMFAEcIZwIAEgMFAEkDCG4DBgAzCBUDBgAeAwUAOQMJAA0DBgAaAwUAGgMGAG4DBgAbCgECGQIDBgECHQMJAIkDCjcKACYDBgBLCA0DBQAmAwY/BgBXCEcJAF0DBgASAwUARwhlABYDBQBJAwhuAwYAMwgVAwYAHgMFAD4DBgAOAwYAGgMFABoDBgBuAwYAG3UAiQNOACYDBgBLCA0DBgAmAwUANQMGAFcIRwkAYgEAFgMFAEcIggMFAEkDCG4DBgAzCBUDBgAeAwUAPQMJAAsJABoDBQAaAwYAbgMGABt1AIkDTgAmAwYASwgNAwUAJgMFADUDBgBXCEcJAIIDBQBHCIIDBQBJAwhuAwYALQMIFQMGAB4DBQBCAwYABQMIHgMFABoDBgBuAwYAGwkmAwYBJwkAiQMGAUAqAwYASwgNAwUAJgMFADUDBgBXCEcJAIIDBQBHCIIDBQBJAwhuA0gVAwYAHgMFAEEDCgADCgAeAwYBGgMGAShCAwYAGwYAJgMGACYDBQCJAwYAbgMGAEsIDQMFACYDBQA1AwYAVwhHCQCCAwUARwiCAwUASQMIbgNIFQMGAB4DBQBGAwoDCCIDYQA+AwYAGwgmAwYAJgMFAIkDBgBuAwYASwgNAwUAJgMFADUDBgBXCEcJAIIDBQBHCIIDBQBJAwhuA0gVAwYAHgMFAEsWACIDYQA+AwYAGQgmAwYAJQhJAhEAJQMGAG4DBgBLCA0DBQAmAwUANQMGAFcIRwkAggMFAEcIggMFAEkDCG4DBgAtAwgVAwYAHgMFAEkDEQAhAmEAPgMGAE4DBgB6AxoAIQMGAG4DBgBLCA0DBQAmAwUANQMGAFEDCQBDCQCCAwUARwiCAwUASQMIbgMGADMIFQMGAB4DBQBOAwoA0gMGAE4DBgB2Aw4HDQAdCG4DBgBLCA0DBgARAgAKAwUANQMGAE0DEQA/CQCCAwUARwiCAwUASQMIbgMGADMIFQMGAB4DBQBOAw4AzgMGAE4DBgBxAwkADgMGAJoDBgBLCA0DBQAFAgMICgMFADUDBgBKAxg/CQCCAwUARwiCAwUASQMIbgMGADMIFQIIHgMFAEoDGQDGAwYATgMGAHIDBQAWAwUAlgMGAEsIDQMGBxQKAwUANQMGAEYDCgcMOgMFAIIDBQBHCIIDBQBJAwhuAwYAMwhGAwUARgMKBw4BAL4DBgBOAwYAcwYAGQMGAJYDBgBLCA4DIgAKAwUANQMGAEIDCgAFAw0AxgMFAEEDCIIDBQBJAwhuAwYAMwhGAwUAQgMKAAUDEgEAtgMGAE4DBgBtAwUAHwYAlgMGAEsJAgceAQASAwYBNgMGAD0DCgATDgDCAwUARwiCAwUASQMIbgMGAC0DCEYDBQA+AwoAEgMWAQSmAwYATgMGAG0DBQAfBgCXCgBFAyoBAB4DTgA/CgAVAxIBBLIDBQAFAjsKPEIDBQANOgMJODIDBgAtAwhHCQA1Aw4AGQIDIgUIigMGAE4DBgBzBgAZAwYAaQAiAwkAPgMmAQAqA04AOgMJAB4DHmRCAwUABgOEQgMFAAkDhgAuAwYAKQMKACEIDQIDCQAyAw4AJQIDOkEANgMGAE4DBgByAwUAFwkAZQM0QxoFADYDBgE2AwYANQMJACUCA3oAQgMFAAYDhEIDBQAJA4YALgMGABYDHgAjLDEDDgA1BgNtADYDBgBOAwYAcQMKAAkDCgBpAzEAQgMGBQBGAwUANQMGADYDBgAxBgdpAEIDBQAFiEIDBQAJAoUALgMGABUDHCcpADYDBQBNBgtQOgMGAE4DBgB2AyRyAyIFAEUEVgMFADUDBgA6AwBRXEYDBQDWAwUAygMGABUDFgAqAwIdADkCAHVEOgMGAE4DBgB5AxoA/FUEPQT8QQIFANkEzQz8zQxRCIECDQAM="];
        case "\u8981\u6211\u5E26\u4F60\u53BB\u770B\u770B\u5417\uFF1F":
          return [494, 52, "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"];
        case "\u8BF4\u771F\u7684\uFF0C":
          return [188, 54, "F0AOQMCAQCZAgEEogEEPQIBAKkDAQA1AwYANgMGAJoDBgCdAwYAPwkAoQMJADEDCQAtAwkAmgMFAJ4DBgA5AwYApQMOADIDCC4DBgCfCQCeAwUAOgMGAKkDDgAzCgArCQBJUwlMUwkAOgMFAK0DDgAtAwkAIgMGAEkDrQBJAwg/CLoDCgAuAwgjCQBJA60ASgMGADkDBgC+AwoALwoAGgMGAE0CTw5NAEoDBQA6AwYAwgMKACkDCQARAwkAogMGAJkDCDkDCQDGAwoAKgMGABIDBgCnCQCZAwYAOgMGAM4DBgApAwIAEQMJAKcJAIUCDwohABcOQQCLAgBOAwYAcSwBAwk4TgM9ABEDUgCmA2IAU34ASgM9ABIDUgCnZgBTfgBKAwYBJgMFAA0DCT4DBgCnZgBTCmsGAEoDBQAmAwUADgMGAD0DBgCnCQBJAwYAUwhlAwYASgMFACYDBQAJAwkAPQMGAKcITQMGAFMIZQMGAEoDBQAmAwUACgMGAEEDBgBVKCMITQMGAFMIZQMGAEoDBQAmAwUABgMJAEEDBgBWAyYAHwhNAwYAUwlmAwYASgMFACYDBQABAwoARQMGAFYDJgAfCE0DBgBTfgBKAwUAJgMFAAMKAEkDBgBVAhsKAB8ITQMGAFN+AEoDBQAmAwUHCQBJAwYAdQMGAB8ITQMGAFMJYAEDBgBKAwUAJgMFAAIDAQBNAwYAdQMGAB8ITQMGAFMIZQMGAEoDBQAmAwUAAQIAEQIANgMGAHUDBgAfCE0DBgBTCGUDBgBKAwUAJgMFABoDBQAyAwYAdQMGAB8ITQMGAFMIZQMGAEoDBQAmAwUAGgMJAC4DBgB1AwYAHwhNAwYAU34ASgMGASYDBQAfDC4DBgB1AwYAHwpTBgBTfgBKAz0AHQMKACoDBgB1AwYAH2YAUwprBgBKAz0AIgMJACYDBgB1AwYAH2YAUwhlAwYASgMGKwkAJgMJACIDBgB1AwYAHRoDBgETCRxTCGUDBgBKAwUAJgMFACsKACIDBgB1AwYAOgMFABMIcwhlAwYASgMFACYDBQApAwoAHgMGAHUDBgA6AwUAEwhzCgFiAwYASgMFACYDBQAuAwkAGgMFAHUDBgA7CBcIc34ASgMFACYDBQAzCgAaAwUAdQMGADsIFwhzfgBKAwUAJgMFADEDCQAWAwUAdQMGADUDBgAXCHMJAAEAUQABAwYASgMFACYDBQA2AwkAEgMFAHUDBgA1AwYAFwhzCGUDBgBKAwUAJgMFADUDBgAWAwUAdQMGAA0EHgMFABcIcwhlAwYASgMFACYDBQA5BBoDBQB1AwYADwIAHwgbCHMIZQMGAEoDBQAmAwUAXwkAdQMGAAoDBBkDBgAbCCIBACECHwprChkAKgMFACYDBQBfCHkDBgAGAwkAFgMFABsIIwYAHQO9ACoDBQAmAwUAXwh5AwYAAgMJABUDCB8IIwYAHQO9ACoDBQAmAwUAWQMIQQIFACUDBgcKABsKAB8IHQMGACEAKQQBBDYBBAUIUgMGAQIdAgMFAFkDBgA+Aw0AIQMWABoDCCMIHQMGAFkDBQAtAwYBAGIDPQBaAwYAPxQhAxIAGQMJACMIHQMGAFYDDC4DEgEAVgM9AFoDBQA/FQAeAw4AGQMKACcIHgMFAE4DEQAxAgMSAQBOAwYBAgEWAQIDBQBVAwkAPgMRAB8NABkDDQAnCB4DBQBGAxIARgMSAQBGAwUAJgMFAFYDBgBGAw0AHwkAGQMNACsIGQMIPQIDEgEAUQMVAD4DBQAmAwUAUgMJAE0DBQAeAwEAGgMNAC8KARcKADECBxUAYQMSAQA2AwUAJgMFACkCARYDDgBSAwUAIQAVAxEAMgMtACkCAxYBAHEDEgAyAwUAYQMqAFcGAEcNADUDKgAuAxIBAIIDDQAtAgUAZyUAVgMFAEUDAgBGIQA3BgEAkQIDAQCpDgUIWgMGAE0AqQClAPwlAwoA/PzZAwYA/PzdAgEAE"];
        case "\u90A3\u91CC\u4EC0\u4E48\u90FD\u6CA1\u6709\u3002":
          return [430, 52, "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"];
        case "\u6211\u8BF4\u8FC7\u7684\u3002":
          return [254, 52, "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"];
        case "\u8FD9\u6761\u8DEF\u6CA1\u6709\u5C3D\u5934\u3002":
          return [429, 52, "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"];
        case "\u0628\u062D\u062B\u062A \u0623\u0646\u0627 \u0623\u064A\u0636\u064B\u0627":
          return [299, 70, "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"];
        case "\u0639\u0646 \u0646\u0647\u0627\u064A\u0629 \u0647\u0630\u0627 \u0627\u0644\u0637\u0631\u064A\u0642.":
          return [441, 56, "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"];
        case "\u0638\u0646\u0646\u062A\u0647\u0627 \u0648\u0631\u0627\u0621 \u0627\u0644\u063A\u0627\u0628\u0629.":
          return [372, 56, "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"];
        case "\u062B\u0645 \u0638\u0646\u0646\u062A\u0647\u0627 \u0648\u0631\u0627\u0621":
          return [284, 67, "Pz8/CIA/A4EngT8JQIA/HUDAPwJAwkAkQMCAPwnAgD8cQME/AoDEQCFAwUA/CIDAgD8bQMJAPwBAxoAggMGAPweAwYA/G4DCQD8AgMaAH4DCQD8GQMKAPxvDQD8BQMUgw0A/BoDCgD8bgMNAPwFAgMKAIIDCgD8GQMKAIIAFQIBAMIDEQD8CQMEBQB6AwoA/BoDCgB+AwUADgMGACkAQQBFAxIA/gEACQABAwIAdgMKAPwaAwoAeQMOAAUDEQAjBQA2AwIAQQMRAPkDBgAOAwkAbgMKAPwaAwoAegMWAxoAGgMKAQApAw0APw4A/xEAAQMVAGYDCgD8GgMKAHsaBxYAFQMWACYDFQA3DQAdBNEDFgcZAGIDCgD8GgMKAH4DEQABAxAaAxoAHQMdADMKAB0DBgDPHQIDFQBiAwoA/BoDCgCBAgMGAA4DBQAZAxkAIgMWADcKAB4DDQDFAgMSAAUDDgBmAwoA/BoDCgCJAgAVAgAmAw4AKQMRADcKABkDFgEAxQMNAA4DBGoDCgD8GgMKAN0CAwUAMgMGADsKABseAM4DAgAVBGoDCgD8GgMKAOUEOQIAPwoAGQIDFNUAjgMKAPwaAwoA/HMKACEDDgD8agMKAPwaAwoA/HMKACoDBPxuAwoA/BoDCgD8cwoALQT8bgMKAPwaAwoATgMCAPwXCgD8pgMKAPwaAwoASgMJAPwTCgD8pgMKAPwaAwoARQMNAPwTCgD8pgMKAJkAegMKAEEDEgBFAgA+AQA5AgA3CgD8LgEAbgMKAJIDCQByAwoAQgMSAEYDAQA7AgA6AwEAMwoAKQD5AwQhBg0ALgMKAI4DEQBuAwoAPQMWAEcGADYDBQA3BgAzCgAdAgMKAQCGAwUAVgMGABUCAxkAKgMKAIoDGG4DCgA/GgBBAwkAMwoAMQMJAC8KABYDIQB6Aw0AUwwRAx4ALgMKADkCAEEDHQBqAwoAOgMGAAIDBgBDDgAtAw0ALw4ALwoADQMxAG4DFQBJAw0ACQMODwEALgMKADoDAgA/JGoDCgA1AwkAAQMGAD0DEQAqAw4AKQMRACsKAAoDOgBmAx0ARgMOAAUDCQARADIDCgA1AwoANgMlAGYDCgA2AwUABQMGAEIDDQApAxAuAw0AKwoAAQNFAF4DJEUDEAYDAgBSAwoANgMNADMOAQIDDQBmAwoAMQMGAA8GAEEDDgAuAw0AKQMOACsKAQMaAQIHHgBaAyoARgMNBwRWAwoAMQMSAC0DCgAKAwoAZgMKADIDBQAPBgBGAwwtAw4ALgMMKwoDFQAVAgMUWw0AAgMWAEEDDQMGACUIIgMKADEDFQAqAwkADwoAZgMKAC0DBgATBgBFAw0ALgMKAC0DDQAnHgAqAw0AUQMGAA4DFgBCAwoDCQARBgMJACIDCQA1AxIAKgMJAA0DBgBmAwoALgMFAA4DBgBKAwkALQMMMgMJACcWAQAxAwkAVgAaAxUAPQMiCxgmAwkAOQMQKgMNAAkDCGYDDC4DAgAJAwoATQMJADMMMQMJACEDEgA+AwUAegMWAD8OAzIAJgMJAD0DDQAlAxYBAgMIZQMOAQ4NCwYLEgEaER4DChEjDg0iAwoRAgsYOQcJAGkGCxoBAhEjDQMqBCoDBgBFAwoAKyxlA/+iHyEAUQYHhAYDFgEANgMETgMGACkDKGUD/+UATgOUBgMKAQBCAwEATQMGAC4DIgBqA//hAEoDmAEDCQBLAgBRAwgyAx4AbgP/3QBFA5wDBgEATgBVAwYANQIDFgBxAgP/0gBKA5kHAgCyAwYAQQcJAIUfCQABAgMRAAEIAYQBzFIDCgUEMUQFAgCxAwoARQMJAKYDBQAJAw4A/MIDBgD8TgMJAEYDCKoDBgANAwoA/MIDCPxKAwxFAwoAqQMJAA4DBgD8wgMJAPxBAw4AQQMNAKkDCgATBgD8wQMJAPw9AxIAQw4Asw4ADgMBAPzBAwoA/DkDGgA1AxEAsgMNAAoDAQD8xwz1BDYDFQIDBQAqAxIAtQMRAAcFAPzGAwkA9gMCAQAdAgMZAAEDCgEAFQIDFgC/FgcE/MoDCQD7DgUGByEACgMSDyEAvgMg/MkDCgD5A0EAEgM9AMceAPzPCgD9AzkAGgMyAM0DGQD8zgMI/AYDKgEAIQIDIgEA1QMU/NIDCPwJAx4BADUGCQjmAwkA/NEDCQD8DQINBPz8/C0DCQD8/Pz8XwoA/Pz8/F8KAPz8/PxeAwYA/Pz8/F4DBgD8/Pz8XQMGAPz8/PxdAwYA/Pz8/F0DBQD8/Pz8YwT8/Pz8ZwIA/Pz8/GYBAPz8/PxlAIw=="];
        case "\u0622\u062E\u0631 \u0645\u0635\u0628\u0627\u062D \u0639\u0644\u0649 \u0627\u0644\u0637\u0631\u064A\u0642.":
          return [521, 56, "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"];
        case "\u0648\u0635\u0644\u062A \u0625\u0644\u0649 \u0630\u0644\u0643 \u0627\u0644\u0645\u0635\u0628\u0627\u062D.":
          return [502, 56, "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"];
        case "\u0644\u0643\u0646\u0651 \u0627\u0644\u0637\u0631\u064A\u0642 \u0627\u0645\u062A\u062F\u0651 \u0623\u0645\u0627\u0645\u064A.":
          return [498, 73, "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"];
        case "\u0623\u062A\u0631\u064A\u062F \u0623\u0646 \u0623\u0631\u064A\u0643\u061F":
          return [295, 58, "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"];
        case "\u0623\u0646\u0627 \u062C\u0627\u062F\u0651.":
          return [162, 61, "GkDAQD8/HsFAPz8ZQQKAwEA/PxnBAoDAQD88gMKAE0ACwUABgMBAPzpAxEASgQLBgAHBQD85gMGDEkDAgALCgcEUQD8HQBpAwUAWQMEBQMWAFMBAPwWBGoDAQBdAwUHCgMIUgMBAPwRAwIAZQMCABECAwIAQxUAAQRSAwUA/A0DBgBlAwYBAgcNAEIDDgBdAwkA/A4DBgBrIgBFAwoAYw0A/AkDCgBpAxYBAFEAaw0A/AkDCgBtAwoAzw0A/AkDCgBuAwUA0w0A/AoDCgAxADcFANcNAPwKAwoAMwUAKQIAGQC/DQD8CgMKAC4DCgEAQgS/DQD8CgMKACkDFgEANgMCAL8NAPwKAwoAKgMaADIDBgC/DQD8CgMKACkDGQAuAwoAvw0A/AoDCgAyAw4AMgMKAL8NAPwKAwoANQIDBQAyAwoAiQAvDQD8CgMKAD0CADYDCgCFAwAvDQD8CgMKAH4DCgCGAwEAKw0A/AoDCgB+AwoAgQMGACsNAPwKAwoAfgMKAIIDCCsNAPwKAwoAfgMKAH0DDQAnDQD8CgMKAH4DCgB+Aw0AJw0A/AoDCgB+AwoAfQMOACcNADkCFQCuAwoAQQMBAC4DCgCCAwwnDQA2Ax4BAKYDCgBCAwIALgMKAIEDDQAjDQAzLgCiAwoAPQMJACoDCgCHDQAjDQAuAzUAmgMKAD4DCgAqAwoAhgMKACMNACkDPQCWAwoAOQMQKgMKAIUDDCMNACoDBgUKBx4AkgMKADkDEQAmAwoAiwwjDQAlAwIBABkCAxoAjgMKAD4DDgAmAwoAigMJAB8NAFkCAxkAhgMKAEMOACYDCgCJAwkAHw0AYQMaAIIDCgBBAwwmAwoAUQIAMwoAHw0AZQMdAHoDCgBHDQAiAwoAUgQyAwYAHw0AaQMhAHEDCgBGAwkAIgMKAFMCADEDCB8OAG0DJgBqAw0AQQMKACIDCgBTBC0CAwgfFgsSTy0AYQMSDw4jDQAiAwoABgMKADEDBgEeBxQeA7EAYQNlACIDCgACAxIALQNIHgOxAGdmACIDCgADGQApA0gjsQBlA2EAIgMKAAMZACkDRgAmA6kAaQNdACIDCAcZAC9CAQApBg8SfHUGDw4wJgMFAAYDFQAtAzIFAPzaAwEACQMSADUGFQj87gQVAgEE/PxVAPz8/Pz8/DUA/Px9AwUA/Px3DgEA/PxqAxYA/PxnHQD8/GEDGPz8bgMNAPz8cQIDAgD8/H0E/Fw=="];
        case "\u0644\u0627 \u0634\u064A\u0621 \u0647\u0646\u0627\u0643.":
          return [285, 62, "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"];
        case "\u0642\u0644\u062A \u0644\u0643.":
          return [153, 43, "LIEIgT8FgEA/AoDAgAeAwIA/BcBAPwGAwYAGgMGAPwSAwEA/AIDCgAWAwoA/A0DBQAVAgAVAgEAvgMKABEDDgD8DwkAFgMCAQAPCgC6AwoAEQMRAPwGAwkAEQMOAAYDEQCyAwoAFxUA/AMNABMaAxoArgMKABYDFQD/DQANAxoHFQCuAwoAFgMVAP8NABYDEAUDDgCyAwoAFQMSAPwDDQAZAwkADgMFALIDCgAbEQD8Aw0AIgQVAgC2AwoAGw4A/AcNAPwCAwoAGw0A/AcNAPwCAwoAGw0A/AcNANkEHgMKABsNAPwHDQDWAwEAHgMKABsNAPwHDQDRAwIAIgMKABsNAH4BABYBAF8NADkIiwQmAwoAGw0AeQMGAA4DBgEAVw0ANgMMggMBACYDCgAbDQB7EQABAxIAUw0ALQMWAHkDBgEAIgMKABsNAHYDFgcZAEsNAC8dAHYDFQAWAwoAGw0AdgMaAxYATw0AKgMeAHYDFgAWAwoAGw0AeQMRAAECAw0ATw0AJQMlAHIDFgAWAwoAGw0AggMGAA0DBgBTDQAhAw4HEQB1AgcJABYDCgAbDQCFAgEAFgBXDQAiAwkABQMOAE4BACUDCBoDCgAbDQDZACcNAB0DCQAOAwxKAwAhAgMJABoDCgAbDQDVAwEAIw0AHQMGABcMRQMCABkCAw0AHgMKABsNAFkCAHIDAgAjDQAeAwkAEgMJAEIDAgAVAgkEJgMKABsNAFsBAG0DCQAfDQAeAw4BAA8JAD0DBgBWAwoAGw0AVgMBAG4DCgAfDQAeAxYBAAYDBgA+AwUAVgMKABsNAFEDBG0DEB8NAB4DHgABAwYAPwkAVgMKABsNAFIDAgBtAxAfDQAjJgMGADkDCQBWAwoAGw0AUgMEcQMNABsNACEDLgA5AwoAVgMKABsNAFMJAHIDCQAbDQAqAyYAOQMNAFIDCgAbDQBNAwoAcQMJABsNADECAxoAOQMSAEkDEhsNAE0DDQByAwobDj8cAQIDAgQhAxoBCCEKA0UAUxIBAGUDmQMSACIDMgthAFIDFgEEQQoHngMZAB0DoQBRAyovvgMZACEDnQBVA/8WAxkAKgNiAxYRAF0DfgcSIxI9AgMVAC0CA0oFAJ4DbgEAlQMSAD0GDxYJBLYHTgkAqQIFAPxJBgsWCQy0="];
        case "\u0647\u0630\u0627 \u0627\u0644\u0637\u0631\u064A\u0642 \u0644\u0627 \u064A\u0646\u062A\u0647\u064A.":
          return [435, 63, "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"];
        default:
          return null;
      }
    }
    function finishLens(T2, w2, h2, renderer2, eyeQuad2, u2) {
      u2.directFinish = { value: 0 };
      const target = trackRT(new T2.WebGLRenderTarget(w2, h2, {
        type: rtType,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: T2.LinearFilter,
        magFilter: T2.LinearFilter
      }));
      const stage = new T2.Scene();
      const material = new T2.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { capture: { value: target.texture }, fringe: u2.fringe, softEdge: u2.softEdge, tick: u2.tick, sensorCrop: u2.sensorCrop },
        vertexShader: `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader: `
  uniform sampler2D capture;
  uniform vec2 sensorCrop;
  uniform float fringe,softEdge,tick;
  varying vec2 v;
  float noise(vec2 a){vec3 p=fract(a.xyx*vec3(.1031,.1030,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
  vec3 splitSample(vec2 uv,vec2 offset){
    if(fringe<.001)return texture2D(capture,uv).rgb;
    return vec3(texture2D(capture,uv+offset).r,texture2D(capture,uv).g,texture2D(capture,uv-offset*.89).b);
  }
  void main(){
    vec2 d=v-.5;
    vec2 optical=d*sensorCrop*vec2(1.7777778,1.);
    float r=length(optical)/.5;
    float edge=smoothstep(.70,2.09,r);
    vec2 shift=d*(.00835*fringe*edge);
    vec3 rgb;
    if(edge<.003||max(fringe,softEdge)<.001){
      rgb=texture2D(capture,v).rgb;
    }else{
      rgb=splitSample(v,shift);
      if(softEdge*edge>.003){
        vec2 radial=normalize(optical);
        vec2 radius=vec2(1./1920.,1./1080.)*softEdge*edge*5.8/sensorCrop;
        vec2 major=radius*radial,minor=radius*.69*vec2(-radial.y,radial.x);
        rgb*=.22;
        for(int i=0;i<8;i++){
          float theta=float(i)*2.39996323;
          vec2 b=(cos(theta)*major+sin(theta)*minor)*sqrt((float(i)+.5)*.125);
          rgb+=splitSample(v+b,shift)*.0975;
        }
      }
    }
    gl_FragColor=vec4(rgb,1.);
    #include <colorspace_fragment>
    gl_FragColor.rgb+=(noise(gl_FragCoord.xy+floor(tick*24.)*71.)-.5)*.028;
  }`
      });
      stage.add(new T2.Mesh(new T2.PlaneGeometry(2, 2), material));
      function present(scene, width, height, crop) {
        renderer2.setRenderTarget(null);
        if (outputRect) {
          renderer2.setViewport(0, -outputRect.y, width, height);
          try {
            renderer2.render(scene, eyeQuad2);
          } finally {
            renderer2.setViewport(0, 0, width, outputRect.viewHeight);
          }
          return;
        }
        if (!crop) {
          renderer2.render(scene, eyeQuad2);
          return;
        }
        const x = Math.max(0, Math.floor(crop.x * width) - 2), y = Math.max(0, Math.floor(crop.y * height) - 2);
        const top = Math.max(0, Math.floor(crop.top * height) - 2);
        renderer2.setScissor(x, y, width - 2 * x, height - top - y);
        renderer2.setScissorTest(true);
        try {
          renderer2.render(scene, eyeQuad2);
        } finally {
          renderer2.setScissorTest(false);
          renderer2.setScissor(0, 0, width, height);
        }
      }
      return (fx2, width, height, crop) => {
        const direct = Math.max(u2.fringe.value, u2.softEdge.value) < 1e-3;
        u2.directFinish.value = direct ? 1 : 0;
        if (direct) {
          present(fx2, width, height, crop);
          return;
        }
        target.setSize(width, height);
        clipDrive(target, 0.013, crop);
        renderer2.setRenderTarget(target);
        renderer2.render(fx2, eyeQuad2);
        present(stage, width, height, crop);
      };
    }
    const driverCamera = { lean: 1, shake: 1, focal: 18, x: 0, y: 0, forward: 0, pitch: Number(document.getElementById("seatPitch").defaultValue) };
    const speedLens = { enabled: true, start: 75, end: 120, wide: 16 };
    let previewKmh = null, activeFocal = 18;
    function focalAtSpeed(kmh) {
      const base = driverCamera.focal;
      if (!speedLens.enabled) return base;
      const t = smoothEdge(speedLens.start, speedLens.end, kmh);
      return mix(base, min(base, speedLens.wide), t);
    }
    let userYaw = 0, lookUp = 0, userRoll = 0, peek = false, offline = false;
    let inspectMirror = 0;
    const renderer = persistentRenderer || new T.WebGLRenderer({
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
      alpha: false
    });
    persistentRenderer = renderer;
    const rtType = hasHalfFloatRT(renderer) ? T.HalfFloatType : T.UnsignedByteType;
    if (!renderer.capabilities.isWebGL2) {
      throw new Error("WebGL2 is required");
    }
    const stageEl = document.getElementById("stage");
    if (renderer.domElement.parentElement !== stageEl) stageEl.append(renderer.domElement);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    // Keep clearAlpha = 0 for offscreen RGBA render targets (cockpit compositing & makeMeter mask)!
    renderer.setClearColor(0, 0);
    let contextLost = false;
    const graphicsKey = "sever.graphics.mode";
    const handheld = document.documentElement.classList.contains("handheld");
    const displayModes = {
      native: { label: "Full HD", width: 1920 },
      hd: { label: "720p", width: 1280 },
      compact: { label: "684p", width: 1216 }
    };
    let displayMode = lightPhone ? "compact" : handheld ? "hd" : "native";
    try {
      const saved = localStorage.getItem(graphicsKey);
      if (Object.hasOwn(displayModes, saved)) displayMode = saved;
      else if (saved === "auto") localStorage.setItem(graphicsKey, displayMode);
    } catch {
    }
    const prefs = handheld ? "sever.mobile." : "sever.desktop.";
    const readPref = (name, fallback) => {
      try {
        return localStorage.getItem(prefs + name) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const writePref = (name, value) => {
      try {
        localStorage.setItem(prefs + name, value);
      } catch {
      }
    };
    const phonePixels = (percent) => Math.round(percent * 1.2) * 16;
    let desktopPercent = handheld ? Math.round(displayModes[displayMode].width / 19.2) : 80;
    {
      const saved = Number(readPref("percent", desktopPercent));
      if (saved >= 50 && saved <= 100) desktopPercent = Math.round(saved);
    }
    function desktopRenderSize(percent = desktopPercent) {
      const cssWidth = Math.max(1, window.innerWidth), cssHeight = Math.max(1, window.innerHeight);
      const scale = Math.min(100, Math.max(50, Number(percent) || 50)) / 100;
      const longest = Math.max(cssWidth, cssHeight);
      const pixels = Math.max(1, Math.floor(Math.min(1920, longest * (window.devicePixelRatio || 1)) * scale));
      return {
        width: Math.max(1, Math.round(pixels * cssWidth / longest)),
        height: Math.max(1, Math.round(pixels * cssHeight / longest))
      };
    }
    function resizeDesktopRender(percent = desktopPercent) {
      if (handheld) return { width: renderer.domElement.width, height: renderer.domElement.height };
      const size = desktopRenderSize(percent);
      sizeDrive(size.width, size.height);
      return size;
    }
    const initialScreen = handheld ? null : desktopRenderSize();
    const w = initialScreen?.width ?? phonePixels(desktopPercent), h = initialScreen?.height ?? w * 9 / 16;
    renderer.setSize(w, h, false);
    const updateShadows = setupWorldShadows(T, renderer, world, lightUniforms);
    let markCabinDirty = null;
    const updateCar = activeVehicle.cabinType === "vaz2101"
      ? buildKopeykaInterior({
          T,
          RoundedBoxGeometry,
          cabin,
          room,
          world,
          renderer,
          lightUniforms,
          updForest,
          updRoad,
          cacheFog,
          trackRT,
          rtType,
          detail,
          lanternColors,
          roseLampColor,
          driverAxisX,
          cockpitMassCentre,
          glassCentre,
          paneTilt,
          paneZ,
          driverCamera,
          bladeRest,
          sweepAngle,
          bladePhase,
          rimFromGrip,
          mix,
          V,
          PI,
          piece,
          group,
          line3,
          cabinFinish,
          fitHeader,
          mirrorOutline,
          mirrorMould,
          mirrorFace,
          mirrorFoot,
          addMirrorWeather,
          fitWipers,
          hangFir,
          buildArms,
          skipDarkCabinLights,
          mergeStaticCabinMeshes,
          buildCabinDepthBatches,
          endless,
          getMileage: () => lifetimeMeters,
          onAssetReady: () => { markCabinDirty?.(); }
        })
      : buildInterior();
    const landscape = trackRT(new T.WebGLRenderTarget(w, h, { type: rtType, depthTexture: new T.DepthTexture(w, h) }));
    const cockpit = trackRT(new T.WebGLRenderTarget(w, h, { type: rtType, samples: offline ? 4 : 0, resolveDepthBuffer: !handheld }));
    // Stage 2.1: Half-resolution volumetric fog target + depth-aware bilateral additive upsample
    const volFogTarget = trackRT(new T.WebGLRenderTarget(Math.max(16, Math.ceil(w / 2)), Math.max(9, Math.ceil(h / 2)), {
      type: rtType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter
    }));
    const volFogOut = trackRT(new T.WebGLRenderTarget(w, h, {
      type: rtType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter
    }));
    const wcInvVP = new T.Matrix4();
    const volFogScene = new T.Scene();
    const volFogMat = new T.ShaderMaterial({
      uniforms: {
        ...lightUniforms,
        sceneDepth: { value: landscape.depthTexture },
        invVP: { value: wcInvVP },
        volCamPos: { value: wc.position },
        readRows: { value: new T.Vector4(1, 0, 0, h) }
      },
      depthTest: false,
      depthWrite: false,
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }",
      fragmentShader: "uniform vec3 volCamPos;\n" + WORLD_LIGHT.replaceAll("cameraPosition", "volCamPos") + `
        uniform sampler2D sceneDepth;
        uniform mat4 invVP;
        uniform vec4 readRows;
        varying vec2 vUv;
        void main() {
          vec2 uv = vUv;
          float d = texture2D(sceneDepth, uv).r;
          bool isSky = d >= 0.9999;
          vec2 camUv = vec2(uv.x, (uv.y - readRows.y) / max(0.0001, readRows.x));
          vec4 ndc = vec4(camUv * 2. - 1., isSky ? 1. : d * 2. - 1., 1.);
          vec4 wp = invVP * ndc;
          vec3 worldPos = wp.xyz / max(1e-5, wp.w);
          vec3 ray = worldPos - volCamPos;
          float len = length(ray);
          vec3 r = ray / max(0.001, len);
          if (isSky) len = fogLimit > 100. ? ${112 + forwardLampExtra}. : 112.;
          vec3 haze = winterVolumetricOnly(r, len);
          gl_FragColor = vec4(haze, len);
        }`
    });
    const volFogQuad = new T.Mesh(new T.PlaneGeometry(2, 2), volFogMat);
    volFogQuad.frustumCulled = false;
    volFogScene.add(volFogQuad);
    const volFogBlendScene = new T.Scene();
    const volFogBlendMat = new T.ShaderMaterial({
      uniforms: {
        landscapeTex: { value: landscape.texture },
        volFogTex: { value: volFogTarget.texture },
        sceneDepth: { value: landscape.depthTexture },
        texelSize: { value: new T.Vector2(1 / volFogTarget.width, 1 / volFogTarget.height) },
        camNear: { value: wc.near },
        camFar: { value: wc.far }
      },
      transparent: false,
      depthTest: false,
      depthWrite: false,
      blending: T.NoBlending,
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }",
      fragmentShader: `
        uniform sampler2D landscapeTex, volFogTex, sceneDepth;
        uniform vec2 texelSize;
        uniform float camNear, camFar;
        varying vec2 vUv;
        float linearizeDepth(float d) {
          float z = d * 2. - 1.;
          return (2. * camNear * camFar) / max(0.0001, camFar + camNear - z * (camFar - camNear));
        }
        void main() {
          vec4 sceneCol = texture2D(landscapeTex, vUv);
          float centerD = texture2D(sceneDepth, vUv).r;
          float centerDist = centerD >= 0.9999 ? 112. : linearizeDepth(centerD);
          vec2 base = vUv - 0.5 * texelSize;
          vec3 sum = vec3(0.);
          float wSum = 0.;
          for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
            vec2 suv = clamp(base + vec2(float(i), float(j)) * texelSize, vec2(0.001), vec2(0.999));
            vec4 tap = texture2D(volFogTex, suv);
            float w = exp(-abs(tap.a - centerDist) * 0.18);
            sum += tap.rgb * w;
            wSum += w;
          }
          vec3 outCol = wSum > 0.001 ? sum / wSum : texture2D(volFogTex, vUv).rgb;
          gl_FragColor = vec4(sceneCol.rgb + outCol, sceneCol.a);
        }`
    });
    const volFogBlendQuad = new T.Mesh(new T.PlaneGeometry(2, 2), volFogBlendMat);
    volFogBlendQuad.frustumCulled = false;
    volFogBlendScene.add(volFogBlendQuad);
    const fx = new T.Scene(), eyeQuad = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    const lensInputs = ["barrel", "fringe", "edgeBlur"].map((name) => document.getElementById(name));
    const lensDefaults = lensInputs.map((input) => Number(input.defaultValue));
    const u = { readRows: { value: new T.Vector4(1, 0, 0, h) }, noiseOrigin: { value: 0 }, actionLens: { value: 0 }, fringe: { value: 0 }, softEdge: { value: 0 }, previous: { value: new T.Matrix4() }, localBeam: { value: new T.Matrix4() }, eyePos: { value: cam.position }, tex: { value: landscape.texture }, inside: { value: cockpit.texture }, depth: { value: landscape.depthTexture }, tick: { value: 0 }, view: { value: 0 }, peek: { value: 0 }, spray: { value: new T.Vector2() }, glows: { value: Array.from({ length: 6 }, () => new T.Vector4()) } };
    u.sensorCrop = { value: new T.Vector2(1, 1) };
    u.rallyFlash = { value: 0 };
    u.eyelids = { value: 0 };
    u.frostEdge = { value: activeWeather.frost };
    u.dashGlow = { value: activeWeather.dashGlow };
    u.grimeState = { value: new T.Vector3(0, 0, 0) };
    volFogMat.uniforms.readRows = u.readRows;
    let outputRect = null;
    function sizeDrive(width, height = width * 9 / 16) {
      const wide = lightPhone && width === 1216 && visibleFrame.x === 0 && visibleFrame.y > 0;
      height = Math.max(1, Math.round(handheld ? width * 9 / 16 : height));
      if (!handheld) {
        const aspect2 = width / height, relative = aspect2 / (16 / 9);
        cam.aspect = wc.aspect = aspect2;
        u.sensorCrop.value.set(Math.min(1, relative), Math.min(1, 1 / relative));
        applyDriveProjection(activeFocal);
      }
      const viewHeight = wide ? Math.round(height * (1 - visibleFrame.y - visibleFrame.top)) : height;
      const y = wide ? Math.round(height * visibleFrame.y) : 0;
      const pad = Math.ceil(height * 0.028) + 2;
      const drop = Math.max(0, y - pad), end = Math.min(height, y + viewHeight + pad), rows = end - drop;
      outputRect = wide ? { y, height, viewHeight, width } : null;
      renderer.domElement.classList.toggle("screenRows", wide);
      u.readRows.value.set(height / rows, -drop / rows, drop, height);
      u.noiseOrigin.value = y;
      for (const layer of [landscape, cockpit]) {
        layer.setSize(width, rows);
        layer.viewport.set(0, -drop, width, height);
        layer.sensorHeight = height;
      }
      const vw = Math.max(16, Math.ceil(width / 2)), vh = Math.max(9, Math.ceil(rows / 2));
      if (volFogTarget.width !== vw || volFogTarget.height !== vh) {
        volFogTarget.setSize(vw, vh);
        volFogBlendMat.uniforms.texelSize.value.set(1 / vw, 1 / vh);
      }
      if (volFogOut.width !== width || volFogOut.height !== rows) {
        volFogOut.setSize(width, rows);
      }
      if (renderer.domElement.width !== width || renderer.domElement.height !== viewHeight)
        renderer.setSize(width, viewHeight, false);
    }
    const belowDash = piece(
      world,
      new T.PlaneGeometry(1.476, 1.58),
      new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false, depthWrite: true })
    );
    belowDash.geometry.rotateX(-PI * 0.5);
    belowDash.geometry.translate(0.307, 0.786, -0.907 + 0.79);
    belowDash.renderOrder = -100;
    belowDash.visible = false;
    const rotationInv = new T.Quaternion(), offsetEye = V();
    const handShutter = driverShutterPass(T, renderer, cam, updateCar, u);
    const drawCockpit = makeBladeBlur(T, renderer, room, cam, cockpit, u);
    const updateMeter = makeMeter(), flushFilm = buildGlassFilm();
    const drawBonnet = makeBonnet(T, renderer, cam, wc, u, cockpit);
    const screenMaterial = new T.ShaderMaterial({ uniforms: u, depthWrite: false, depthTest: false, vertexShader: `
varying vec2 v;void main(){v=uv; gl_Position=vec4(position.xy,0.,1.);}`, fragmentShader: FX_SHADER });
    piece(fx, new T.PlaneGeometry(2, 2), screenMaterial);
    const captureLens = finishLens(T, w, h, renderer, eyeQuad, u);
    function applyLens(values) {
      const [shape, fringe, blur] = values.map((t) => t * 0.01);
      u.actionLens.value = shape;
      u.fringe.value = fringe;
      u.softEdge.value = blur;
      setDriveFocal(0, true);
    }
    function setDriveFocal(kmh, force = false) {
      const focal = (window.pioneer.focus && activeVehicle.cabinType !== "vaz2101") ? 79 : inspectMirror < 0 ? 45 : inspectMirror > 0 ? 62 : Math.max(10, Math.min(48, focalAtSpeed(previewKmh ?? kmh) + (photoMode?.open ? photoMode.fovOffset : 0)));
      if (!force && activeFocal === focal) return;
      activeFocal = focal;
      applyDriveProjection(focal);
    }
    function applyDriveProjection(focal) {
      const shape = u.actionLens.value, center = mix(0.98, 0.998 * 1.06 / Math.tan(1.06), shape);
      cam.fov = wc.fov = 360 / PI * Math.atan(Math.tan(PI / 6) * (17.5 / focal) * 0.98 * (1 - 0.134 * shape) / center * u.sensorCrop.value.y);
      cam.updateProjectionMatrix();
      wc.updateProjectionMatrix();
    }
    applyLens(lensDefaults);
    if (!handheld) sizeDrive(w, h);
    const bodyOrientation = new T.Quaternion(), seatAxes = new T.Euler(), localSeat = V();
    const tilt = V(), headOrigin = V();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function impactPose(st) {
      const age = st.crashAge;
      if (driverCamera.shake === 0) return;
      if (!(age > 0)) {
        if (st.polePower > 0) {
          const t = st.poleAge, weight = st.polePower * min(1, driverCamera.shake) * (reducedMotion.matches ? 0.13 : 1);
          const rebound = smoothEdge(0.35, 0.52, t) * (1 - smoothEdge(0.52, 0.72, t));
          const reach2 = weight * (0.48 * smoothEdge(0, 0.14, t) * (1 - smoothEdge(0.14, 0.49, t)) - 0.045 * rebound);
          const dip2 = weight * (0.46 * smoothEdge(0.015, 0.17, t) * (1 - smoothEdge(0.17, 0.53, t)) - 0.035 * rebound);
          cam.position.z = mix(cam.position.z, -0.341, reach2);
          cam.position.y = mix(cam.position.y, 0.978, dip2);
          cam.position.x += 0.035 * reach2 * st.poleSide;
          cam.rotation.set(
            mix(cam.rotation.x, -0.44 + 0.16 * smoothEdge(17.5, 35, activeFocal), dip2),
            cam.rotation.y + 0.035 * reach2 * st.poleSide,
            cam.rotation.z - 0.08 * dip2 * st.poleSide,
            "YXZ"
          );
        }
        return;
      }
      const severity = smoothEdge(70, 115, st.crashSpeed);
      const side = st.crashSide;
      const amount = min(1, driverCamera.shake) * (reducedMotion.matches ? 0.13 : 1);
      const contact = 0.248 - 0.055 * severity;
      const forward = smoothEdge(0, contact, age);
      const dip = smoothEdge(0.032, contact + 0.045, age);
      const hit = max(0, age - contact), rest = smoothEdge(0.24, 1.22, hit);
      const recoil = st.recoverableHit ? 0 : (1 - exp(-hit * 18)) * exp(-hit * 3.1) * (1 + 0.25 * sin(20 * hit));
      const wobble = st.recoverableHit ? 0 : sin(hit * 27) * exp(-9 * hit);
      const reach = amount * forward, down = amount * dip;
      const offset = 0.021 * side + 9e-3 * sin(2.2 * side + 0.7);
      cam.position.x = mix(cam.position.x, driverAxisX + offset + 0.015 * side * rest, reach);
      cam.position.y = mix(cam.position.y, 1.003 - 0.025 * severity - 0.027 * rest + 0.03 * recoil - 8e-3 * wobble, down);
      cam.position.z = mix(cam.position.z, -0.326 - 0.015 * severity + 0.093 * recoil + (st.recoverableHit ? -5e-3 : 0.013) * rest, reach);
      const narrow = smoothEdge(17.5, 35, activeFocal);
      const nod = -0.416 - 0.044 * severity - 0.047 * rest + 0.168 * recoil - 0.058 * wobble + 0.175 * narrow;
      cam.rotation.set(
        mix(cam.rotation.x, nod, down),
        mix(cam.rotation.y, 0.036 * side + 0.027 * rest, reach),
        mix(cam.rotation.z, -0.105 * side - 0.065 * rest + 0.053 * side * wobble, down),
        "YXZ"
      );
    }
    function cameraPose(st) {
      const motion = smoothEdge(0.2, 14, st.speed), distance = st.s;
      const lean = driverCamera.lean * st.headLean, hit = driverCamera.shake;
      const rough = motion * (85e-5 * sin(1.74 * distance) + 145e-5 * sin(distance * 0.81) + 32e-4 * sin(distance * 0.46) + 0.085 * st.rough);
      cam.position.set(
        driverAxisX + driverCamera.x * 0.01 + st.headX + 2e-3 * motion * sin(distance * 0.243) + 0.205 * lean + hit * st.strikeSide,
        1.083 + driverCamera.y * 0.01 + rough - 0.102 * lean * lean + hit * st.strikeUp,
        0.14 - driverCamera.forward * 0.01 + st.headZ + st.seatBack - 0.016 * abs(st.look) + hit * 0.26 * st.strikePitch
      );
      cam.rotation.set(
        -0.139 + driverCamera.pitch * PI / 180 + lookUp + rough * 0.94 + 0.22 * st.bodyPitch - 0.24 * st.roadPitch + hit * st.strikePitch,
        st.look + userYaw + hit * st.hitHeading,
        -0.24 * st.bodyRoll - 0.32 * st.roadRoll + rough * 0.61 + userRoll + (photoMode?.open ? photoMode.rollRad : 0) - lean + hit * st.strikeRoll,
        "YXZ"
      );
      if (st.titleShot) {
        const f = st.titleShot;
        cam.position.set(f.x, f.y + rough * 0.25, f.z);
        cam.rotation.set(f.pitch + rough * 0.28, f.yaw, f.roll + rough * 0.12, "YXZ");
      } else if (inspectMirror) {
        cam.position.set(driverAxisX + driverCamera.x * 0.01, 1.083 + driverCamera.y * 0.01, 0.14 - driverCamera.forward * 0.01);
        const dx = (inspectMirror < 0 ? -0.632 : 1.283) - cam.position.x;
        const dz = 0.878 + cam.position.z;
        const yaw = Math.atan2(-dx, dz) - (inspectMirror < 0 ? 0.145 : 0.108);
        cam.rotation.set(Math.atan2(1.04 - cam.position.y, Math.hypot(dx, dz)), yaw, 0, "YXZ");
      } else if (window.pioneer.focus && activeVehicle.cabinType !== "vaz2101") {
        cam.position.set(0.191, 0.925, -0.108);
        cam.rotation.set(-0.356, -0.174, 0, "YXZ");
      } else impactPose(st);
      bodyOrientation.setFromEuler(seatAxes.set(st.roadPitch + st.bodyPitch, -st.body, st.roadRoll + st.bodyRoll, "YXZ"));
      wc.quaternion.multiplyQuaternions(bodyOrientation, cam.quaternion);
      headOrigin.set(st.x, cockpitMassCentre.y + 0.217 + st.ht + st.roadY, -st.s);
      wc.position.copy(cam.position).sub(cockpitMassCentre).applyQuaternion(bodyOrientation).add(headOrigin);
      wc.updateMatrixWorld();
      cam.updateMatrixWorld();
    }
    const skyBase = new T.Color(), sortedLights = [];
    const darkLampSlots = Array.from({ length: 6 }, (_, i) => new T.Vector4(0, 4096, 4096 + 32 * i, -1));
    const curvedMaterials = /* @__PURE__ */ new Set();
    if (lastLantern) world.traverse((o) => {
      const m = o.material;
      if (m?.isShaderMaterial && (m.uniforms.forestAlbedo || m.uniforms.roadProfile)) curvedMaterials.add(m);
    });
    let curveProgram = false;
    function selectLanternCurve(active) {
      if (active === curveProgram) return;
      curveProgram = active;
      for (const mat of curvedMaterials) {
        if (active) mat.defines.LANTERN_CURVE = 1;
        else delete mat.defines.LANTERN_CURVE;
        mat.needsUpdate = true;
      }
    }
    const updateLanternWords = createLanternWords(T, world);
    function updateScene(st) {
      if (lastLantern) {
        presentLanternArc(st);
        selectLanternCurve(lanternArc.value.w > 0);
        updateLanternWords(st, wc);
      }
      const { x, s, t, body } = st;
      const aim = lightUniforms.aim.value.set(0, 0, -1).applyQuaternion(bodyOrientation);
      lightUniforms.beamUp.value.set(0, 1, 0).applyQuaternion(bodyOrientation);
      lightUniforms.car.value.set(x, 0.85 + st.ht + st.roadY, -s).addScaledVector(aim, 0.53);
      lightUniforms.airTime.value = t;
      lightUniforms.skyTime.value = t;
      if (u.frostEdge) {
        const sp = Math.min(1, (st.speed || 0) / 34);
        u.frostEdge.value = activeWeather.frost * (0.72 + 0.35 * sp);
        u.dashGlow.value = activeWeather.dashGlow * (0.85 + 0.25 * sp);
      }
      lightUniforms.unshadowedMist.value = detail.mobileDrive;
      lightUniforms.fogSamples.value = detail.fog ? 2 : 6;
      sortedLights.length = 0;
      for (const lamp of allLamps) if (!lamp.disabled) sortedLights.push(lamp);
      const rankLamp = (L) => {
        const back = L.z + s;
        return abs(back) + (back > 70 ? forwardLampExtra * 2.7 : 0);
      };
      sortedLights.sort((a, b) => rankLamp(a) - rankLamp(b) || b.z - a.z);
      while (sortedLights.length < 6) sortedLights.push(darkLampSlots[sortedLights.length]);
      for (let i = 0; i < 6; i++) lightUniforms.lamps.value[i].copy(sortedLights[i]);
      st.sorted = sortedLights;
      const sky = 0.45 + 0.21 * cos(0.031 * s - 0.46) + 0.12 * sin(0.069 * s);
      lightUniforms.skyGlow.value = sky;
      lightUniforms.clearing.value = smoothEdge(1, 23, (gladeWidth(s, -1) + gladeWidth(s, 1)) * 0.5);
      const wPreset = activeWeather;
      world.background = skyBase.setRGB(
        wPreset.skyRGB[0] + wPreset.skyGlowRGB[0] * sky,
        wPreset.skyRGB[1] + wPreset.skyGlowRGB[1] * sky,
        wPreset.skyRGB[2] + wPreset.skyGlowRGB[2] * sky
      );
      lightUniforms.skyGlow.value = sky * wPreset.skyBoost;
      lightUniforms.fogLimit.value = 109 * wPreset.fogLimitScale;
      updRoad.ensure?.(s);
      kareliaWorld.update(s);
      updForest(t, s);
    }
    const visibleFrame = { x: 0, y: 0, top: 0 };
    function updateFrameBounds(stage) {
      const sw = stage.clientWidth, sh = stage.clientHeight;
      const aspect2 = sw && sh ? sw / sh : 16 / 9;
      visibleFrame.x = Math.max(0, 0.5 * (1 - aspect2 * 9 / 16));
      const y = Math.max(0, 0.5 * (1 - 16 / (9 * aspect2)));
      const offset = Math.max(0, y - 0.112);
      visibleFrame.top = y - offset;
      visibleFrame.y = y + offset;
      stage.style.setProperty("--framing-offset", offset * 100 + "%");
      if (lightPhone && !offline && cockpit.width === 1216) sizeDrive(cockpit.width);
    }
    function clipDrive(target, margin, crop) {
      target.scissorTest = false;
      if (!crop) return;
      const x = Math.max(0, Math.floor(target.width * (crop.x - margin)) - 2);
      const y = Math.max(0, Math.floor(target.height * (crop.y - margin)) - 2);
      const top = Math.max(0, Math.floor(target.height * (crop.top - margin)) - 2);
      target.scissor.set(x, y, target.width - 2 * x, target.height - top - y);
      target.scissorTest = !!(x || y);
    }
    function renderDriveFrame(st, prior, rear = "lite", exporting = false) {
      const crop = handheld && !exporting && detail.crop ? visibleFrame : null;
      const border = Math.max(u.fringe.value, u.softEdge.value) > 1e-3 ? 0.013 : 0;
      clipDrive(cockpit, 0.015 + border, outputRect ? null : crop);
      clipDrive(landscape, 0.08 + border, outputRect ? null : crop);
      const t = st.t;
      setDriveFocal(prior.lensKmh ?? prior.speed * 3.6);
      cameraPose(prior);
      u.previous.value.multiplyMatrices(wc.projectionMatrix, wc.matrixWorldInverse);
      setDriveFocal(st.lensKmh ?? st.speed * 3.6);
      cameraPose(st);
      u.previous.value.multiply(wc.matrixWorld).multiply(wc.projectionMatrixInverse);
      u.localBeam.value.extractRotation(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
      updateScene(st);
      updRoad.wind(renderer, st.s, t);
      updSnow(st);
      updateShadows(st);
      handShutter.begin(st, prior);
      updateCar(st, rear);
      u.tick.value = t;
      u.view.value = st.look + userYaw;
      u.peek.value = +peek;
      u.rallyFlash.value = st.recoverableHit ? smoothEdge(0, 0.15, st.crashAge) * (1 - smoothEdge(0.23, 0.94, st.crashAge)) * (reducedMotion.matches ? 0.4 : 1) : 0;
      u.eyelids.value = st.recoverableHit ? smoothEdge(2, 3.9, st.crashAge) : st.wakeAge < 1.32 ? 1 - smoothEdge(0.14, 1.32, st.wakeAge) : 0;
      u.spray.value.set(st.sprayL, st.sprayR);
      if (st.titleShot) u.grimeState.value.set(0, 0, 0);
      else u.grimeState.value.set(glassSolver?.grimeOutside ?? 0, glassSolver?.grimeSwept ?? 0, glassSolver?.grimePrev ?? 0);
      belowDash.quaternion.copy(wc.quaternion).multiply(rotationInv.copy(cam.quaternion).invert());
      belowDash.position.copy(wc.position).sub(offsetEye.copy(cam.position).applyQuaternion(belowDash.quaternion));
      belowDash.visible = !peek;
      updRoad(t, st.s, wc);
      cacheFog(wc);
      const useHalfFog = detail.volFogHalf && !exporting && rtType === T.HalfFloatType;
      lightUniforms.externalVolFog.value = useHalfFog;
      renderer.setRenderTarget(landscape);
      try {
        if (detail.trees && !exporting) updForest.renderFront(renderer, wc);
        else renderer.render(world, wc);
      } finally {
        lightUniforms.externalVolFog.value = false;
      }
      if (useHalfFog) {
        wcInvVP.multiplyMatrices(wc.projectionMatrix, wc.matrixWorldInverse).invert();
        volFogBlendMat.uniforms.camNear.value = wc.near;
        volFogBlendMat.uniforms.camFar.value = wc.far;
        const oldAutoClear = renderer.autoClear;
        renderer.autoClear = true;
        renderer.setRenderTarget(volFogTarget);
        renderer.render(volFogScene, eyeQuad);
        renderer.setRenderTarget(volFogOut);
        renderer.render(volFogBlendScene, eyeQuad);
        renderer.autoClear = oldAutoClear;
        u.tex.value = volFogOut.texture;
      } else {
        u.tex.value = landscape.texture;
      }
      belowDash.visible = false;
      drawBonnet(peek);
      drawCockpit(t, peek);
      handShutter.draw();
      updateMeter(st);
      if (!peek) flushFilm(t);
      captureLens(fx, cockpit.width, cockpit.sensorHeight || cockpit.height, crop);
    }
    function drawDrive(st, prior, rear = "lite", exporting = false) {
      const saved = detail;
      if (exporting) detail = originalDetail;
      try {
        renderDriveFrame(st, prior, rear, exporting);
      } finally {
        detail = saved;
      }
    }
    function getWavePCM() {
      return getCachedAudio().wave;
    }
    function createWaveLayer(fs, pcm) {
      const period = pcm.length, n = 8e3 / fs, sin2 = Math.sin, cos2 = Math.cos, pi = Math.PI;
      const wrap = (p2) => (p2 % period + period) % period;
      const read = (p2) => {
        const i = Math.floor(p2), j = i + 1 === period ? 0 : i + 1;
        return pcm[i] + (pcm[j] - pcm[i]) * (p2 - i);
      };
      function band(q) {
        let a2 = 0, b2 = 0, c = 0, u2 = 0, v = 0;
        function step(x) {
          const y = a2 * u2 + b2 * (x - v), z = v + b2 * u2 + c * (x - v);
          u2 = 2 * y - u2;
          v = 2 * z - v;
          return y / q;
        }
        step.tune = (f) => {
          const g = Math.tan(pi * f / fs);
          a2 = 1 / (1 + g * (g + 1 / q));
          b2 = g * a2;
          c = g * b2;
        };
        step.clear = () => {
          u2 = v = 0;
        };
        return step;
      }
      const low = band(2.4), high = band(3.9), body = band(1.3), pulse = band(4.15);
      body.tune(99);
      const attack = 1 - Math.exp(-1 / (0.085 * fs)), release = 1 - Math.exp(-1 / (0.17 * fs));
      const a = new Float32Array(Math.round(fs * 0.0973)), b = new Float32Array(Math.round(fs * 0.1467));
      const follow = 1 - Math.exp(-1 / (0.035 * fs));
      const easeDown = 1 - Math.exp(-1 / (0.052 * fs)), easeUp = 1 - Math.exp(-1 / (0.225 * fs));
      let keyPower = 0, carGain = 1;
      let ai = 0, bi = 0, t = 0, p = 0, r = 0, amp = 0, running = false;
      return function playWave(left, right, s, reset) {
        if (!s.wave) {
          running = false;
          return;
        }
        if (!running || reset) {
          t = s.waveClock || 0;
          p = wrap(8e3 * (0.8 * t - 0.018 / 0.317 * cos2(t * 0.317) - 9e-3 / 0.109 * cos2(t * 0.109)));
          r = wrap(8e3 * (0.797 * t + 7.13 - 0.017 / 0.241 * cos2(t * 0.241 + 2.6) - 9e-3 / 0.511 * cos2(t * 0.511)));
          ai = bi = 0;
          a.fill(0);
          b.fill(0);
          low.clear();
          high.clear();
          body.clear();
          pulse.clear();
          amp = keyPower = 0;
          carGain = 1;
          running = true;
        }
        const level = 1.18 * s.wave * (0.25 + 0.75 * Math.min(1, s.speed / 16));
        for (let i = 0; i < left.length; ) {
          const end = Math.min(i + 64, left.length);
          const dp = n * (0.8 + 0.018 * sin2(0.317 * t) + 9e-3 * sin2(0.109 * t));
          const dr = n * (0.797 + 0.017 * sin2(0.241 * t + 2.6) + 9e-3 * sin2(0.511 * t));
          const lift = 0.56 * sin2(0.421 * t) + 0.31 * sin2(0.913 * t + 1.6) + 0.13 * sin2(0.148 * t);
          const drift = 0.53 * sin2(0.333 * t + 2.2) + 0.32 * sin2(0.792 * t) + 0.15 * sin2(0.109 * t + 2.1);
          low.tune(202 * Math.pow(2, 1.02 * lift));
          high.tune(516 * Math.pow(2, 0.88 * drift));
          const swell = 0.68 + 0.22 * sin2(t * 0.614 + 0.92 * sin2(0.173 * t)) + 0.14 * sin2(0.248 * t + 1.7) + 0.09 * sin2(1.13 * t);
          const push = 0.5 - 0.5 * cos2(2 * pi * t / 1.53 + 0.68 * sin2(t * 0.463) + 0.38 * sin2(t * 0.177));
          const weight = 0.13 + 1.65 * push * push * (0.92 + 0.08 * sin2(0.862 * t));
          pulse.tune(150 + 6 * sin2(0.512 * t) + 3 * sin2(0.82 * t));
          const target = level * (0.37 + 0.63 * swell), shade = 0.42 + 0.17 * sin2(0.392 * t + 0.4);
          t += (end - i) / fs;
          for (; i < end; i++) {
            const x = read(p), y = read(r);
            p += dp;
            r += dr;
            if (p >= period) p -= period;
            if (r >= period) r -= period;
            const mid = x * (1 - shade) + y * shade;
            const bottom = body(mid), hit = weight * pulse(mid), l = low(0.77 * x + 0.23 * y), h2 = high(0.35 * x + 0.65 * y);
            const wide = a[ai], late = b[bi];
            a[ai] = 0.37 * l + 0.69 * h2 + 0.09 * x + 0.46 * hit + 0.59 * late;
            b[bi] = 0.4 * l + 0.58 * h2 + 0.11 * y + 0.36 * hit - 0.56 * wide;
            if (++ai === a.length) ai = 0;
            if (++bi === b.length) bi = 0;
            amp += (target - amp) * (target > amp ? attack : release);
            const key = amp * hit;
            keyPower += follow * (key * key - keyPower);
            const over = Math.max(0, keyPower - 225e-6);
            const aim = 1 - 0.438 * over / (over + 25e-4);
            carGain += (aim - carGain) * (aim < carGain ? easeDown : easeUp);
            const mono = 0.07 * mid + 0.09 * bottom + 0.4 * l + 0.74 * h2 + hit;
            const wetL = 0.58 * wide + 0.08 * late, wetR = 0.56 * late + 0.08 * wide;
            left[i] = Math.max(-1, Math.min(1, left[i] * carGain + amp * (mono + wetL)));
            right[i] = Math.max(-1, Math.min(1, right[i] * carGain + amp * (mono + wetR)));
          }
        }
      };
    }
    function getWiperPCM() {
      return getCachedAudio().wiper;
    }
    function createWiperLayer(fs, pcm) {
      const hz = 48e3, length = pcm.length / 6, step = hz / fs;
      let previous = null, clock = 0;
      function add(left, right, index, age) {
        let p = age * hz;
        if (p >= length || p + left.length * step <= 0) return;
        const offset = index * length * 2;
        for (let i = 0; i < left.length && p < length - 1; i++, p += step) {
          if (p < 0) continue;
          const j = Math.floor(p), k = offset + 2 * j, t = p - j;
          const gain = 1.15;
          left[i] = Math.max(-1, Math.min(1, left[i] + gain * (pcm[k] + (pcm[k + 2] - pcm[k]) * t)));
          right[i] = Math.max(-1, Math.min(1, right[i] + gain * (pcm[k + 1] + (pcm[k + 3] - pcm[k + 1]) * t)));
        }
      }
      return function wiperLayer(left, right, s, reset) {
        const w2 = s.wiper;
        if (!w2) {
          previous = null;
          return;
        }
        if (w2 !== previous) {
          if (reset || !previous || w2.start !== previous.start || Math.abs(w2.age - clock) > 0.055) clock = w2.age;
          previous = w2;
        }
        if (w2.gap < length / hz) add(left, right, (w2.index + 2) % 3, clock + w2.gap);
        add(left, right, w2.index, clock);
        clock += left.length / fs;
      };
    }
    function registerImpact(car, kind, side, speed, fatal = false) {
      if (!Number.isFinite(speed) || speed < 0.32 || !Number.isFinite(car.t)) return;
      const t = car.t;
      const priority = fatal ? 4 : kind === "tree" ? 3 : kind === "pole" ? 2 : 1;
      const history2 = car.impactSounds || [];
      const last = history2[history2.length - 1];
      const bundled = last && t - last.t < 0.065;
      if (bundled && last.priority >= priority) return;
      const recent = history2.filter((h2) => t - h2.t < 1.12 && (!bundled || h2 !== last));
      const force = Math.min(1, speed / (kind === "marker" ? 15 : kind === "pole" ? 19 : 14));
      const level = Math.sqrt(force);
      const pan = Math.max(-1, Math.min(1, side));
      recent.push({ t, kind, pan, level, fatal, priority });
      car.impactSounds = recent.slice(-4);
    }
    function activeImpacts(car, blockSeconds) {
      const events = car.impactSounds;
      if (!events?.length) return null;
      const time = car.t - blockSeconds;
      if (time - events[events.length - 1].t > 1.12) return null;
      return { time, events, offline: blockSeconds > 0 };
    }
    let impactPCM;
    function getImpactPCM() {
      return getCachedAudio().impact;
    }
    function createImpactLayer(fs, pcm) {
      const hz = 48e3, step = hz / fs;
      let previous = null, clock = 0, latest = -Infinity;
      function voice(l, r, age, start, frames, gain, pan, fade = 0) {
        let p = age * hz;
        if (p >= frames || p + step * l.length <= 0) return;
        const gl = gain * Math.sqrt(1 - 0.55 * pan), gr = gain * Math.sqrt(1 + 0.55 * pan);
        for (let i = 0; i < l.length && p < frames - 1; i++, p += step) {
          if (p < 0) continue;
          const j = Math.floor(p), k = 2 * (start + j), d = p - j;
          const a = fade && p > frames - fade ? (frames - p) / fade : 1;
          const e = a * a * (3 - 2 * a);
          l[i] += (pcm[k] + d * (pcm[k + 2] - pcm[k])) * gl * e;
          r[i] += (pcm[k + 1] + d * (pcm[k + 3] - pcm[k + 1])) * gr * e;
        }
      }
      return function impactLayer(l, r, s, reset) {
        const q = s.impacts;
        if (!q) {
          previous = null;
          latest = -Infinity;
          return;
        }
        if (previous !== q) {
          const t = q.events[q.events.length - 1].t;
          if (!previous || reset || q.offline || Math.abs(q.time - clock) > 0.055) clock = q.time;
          if (!q.offline && t !== latest && q.time - t < 0.09) clock = t;
          latest = t;
          previous = q;
        }
        for (let i = 0; i < q.events.length; i++) {
          const h2 = q.events[i], age = clock - h2.t;
          if (age > 1.1) continue;
          const pan = h2.pan, g = h2.level;
          if (h2.kind === "marker") {
            voice(l, r, age, 133440, 8640, 0.086 * g, pan);
          } else if (h2.kind === "pole") {
            voice(l, r, age, 0, 52800, 0.205 * g, pan);
          } else {
            const side = !h2.fatal && Math.abs(pan) > 0.6;
            voice(l, r, age, 52800, side ? 13920 : 32640, (side ? 0.175 : 0.244) * g, pan, side ? 6e3 : 0);
            if (h2.fatal) voice(l, r, age, 85440, 48e3, 0.155 * g, pan * 0.27);
          }
        }
        clock += l.length / fs;
      };
    }
    function makeStraightSix(fs) {
      const orders = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 18, 24, 30, 36, 42, 48];
      const phase = [0.23, 1.21, -0.74, 2.38, 0.55, 0, 1.13, -2.16, -0.93, 2.1, -1.23, 0.55, -2.24, 2.57, 0.79, -0.56, 2.3, -1.54];
      const fit = [
        [39, 1, 4, 9, 11, 5, 110, 7, 9, 7, 7, 62, 7, 19, 12, 6, 5, 2, 2],
        [52, 1, 4, 9, 10, 5, 133, 6, 6, 7, 6, 59, 5, 14, 9, 4, 3, 3, 2],
        [67, 1, 3, 11, 10, 5, 136, 9, 7, 9, 6, 28, 5, 11, 9, 6, 5, 4, 2],
        [89, 1, 3, 14, 10, 6, 161, 7, 6, 7, 5, 36, 6, 13, 9, 9, 7, 5, 3],
        [107, 2, 6, 18, 11, 7, 145, 7, 7, 10, 4, 31, 6, 14, 11, 7, 5, 4, 2],
        [128, 2, 9, 14, 10, 6, 124, 5, 12, 18, 7, 43, 5, 18, 20, 6, 3, 3, 2],
        [141, 3, 24, 15, 13, 6, 130, 9, 9, 13, 7, 39, 7, 20, 29, 5, 3, 2, 2],
        [155, 4, 39, 25, 26, 8, 102, 10, 9, 18, 7, 29, 9, 14, 23, 4, 4, 2, 2],
        [169, 4, 34, 32, 43, 10, 86, 6, 6, 20, 11, 28, 11, 12, 18, 5, 4, 3, 2],
        [182, 6, 28, 31, 42, 11, 92, 7, 18, 16, 14, 37, 15, 15, 22, 6, 3, 2, 2],
        [195, 7, 35, 33, 39, 11, 94, 8, 10, 12, 10, 31, 10, 24, 10, 4, 3, 2, 2],
        [205, 8, 24, 28, 37, 12, 100, 9, 7, 11, 15, 41, 7, 24, 13, 5, 3, 2, 1],
        [217, 11, 21, 24, 38, 10, 95, 9, 8, 10, 20, 31, 6, 36, 12, 5, 4, 3, 2],
        [225, 12, 20, 20, 39, 9, 86, 7, 8, 9, 23, 29, 7, 40, 9, 6, 5, 3, 2],
        [247, 10, 26, 18, 31, 11, 86, 12, 11, 15, 17, 41, 6, 31, 12, 6, 3, 3, 1],
        [271, 8, 29, 20, 25, 8, 91, 11, 13, 16, 14, 42, 5, 25, 15, 7, 4, 2, 1],
        [300, 11, 25, 27, 24, 8, 80, 10, 12, 13, 12, 33, 9, 28, 11, 5, 5, 3, 1],
        [350, 10, 21, 28, 25, 8, 74, 10, 11, 15, 12, 25, 8, 25, 13, 5, 4, 2, 1]
      ];
      const N = 1024, low = [], high = [], breath = [];
      const waves = orders.map((order, h2) => Float32Array.from({ length: N }, (_, i) => 1e-3 * Math.cos(i * order * 2 * Math.PI / N + phase[h2])));
      for (const row of fit) {
        const bottom = new Float32Array(N + 1), top = new Float32Array(N + 1), res = new Float32Array(N + 1);
        for (let h2 = 0; h2 < orders.length; h2++) {
          const table = orders[h2] < 7 ? bottom : top;
          for (let i = 0; i < N; i++) {
            table[i] += row[h2 + 1] * waves[h2][i];
            if (orders[h2] === 3 || orders[h2] === 4) res[i] += row[h2 + 1] * waves[h2][i];
          }
        }
        bottom[N] = bottom[0];
        top[N] = top[0];
        res[N] = res[0];
        low.push(bottom);
        high.push(top);
        breath.push(res);
      }
      function band(hz2, q) {
        const w2 = 2 * Math.PI * hz2 / fs, alpha = Math.sin(w2) / (2 * q), a = 2 * Math.cos(w2) / (1 + alpha), b = (1 - alpha) / (1 + alpha), g = Math.sqrt(3 * alpha / (1 + alpha));
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        return (x) => {
          const y = g * (x - x2) + a * y1 - b * y2;
          x2 = x1;
          x1 = x;
          y2 = y1;
          y1 = y;
          return y;
        };
      }
      const chassis = band(38, 1.75), roll = band(83, 0.95), tyre = band(252, 0.66), hiss = band(1360, 0.71), inlet = band(620, 2.1), fire = band(162, 1.23), valve = band(1320, 1.15), lowAir = band(79, 1.5), powderL = band(880, 0.78), powderR = band(970, 0.8), gravelL = band(3090, 1.1), gravelR = band(3230, 1.3), rattle = band(72, 3.8), box = band(213, 1.85), wander = band(9, 0.59), buffet = band(4, 0.72);
      const windLowL = band(195, 1.45), windLowR = band(218, 1.45), windHighL = band(560, 2.5), windHighR = band(625, 2.5);
      let windEnv = 0, turboEnv = 0, turboPhase = 0;
      let seed = 50133;
      const noise = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return seed / 2147483648;
      };
      const c = (t) => 1 - Math.exp(-1 / (fs * t)), toHz = c(0.022), open = c(0.032), close = c(0.044), hang = c(0.097), fast = c(0.012), slow = c(0.084), tail = c(0.136);
      const clamp2 = (x) => Math.min(1, Math.max(0, x));
      let theta = 0, hz = 43.5, load = 0, rumble = 0, speed = 0, slip = 0, L = 0, R = 0, gear = 1, clack = 0, thump = 0, flutter = 0, rough = 0, prevHit = 0;
      let snow = 0, index = 0, roadLevel2 = 0.75;
      const delay = new Float32Array(Math.max(1, Math.floor(fs * 0.0113)));
      let smoothed = 0, next = 0, pos = 0, lp = 0, lp2 = 0, softL = 0, softR = 0, airL = 0, airR = 0;
      const shelf = 1 - Math.exp(-2 * Math.PI * 4450 / fs);
      const banks = [0, 1, 0, 0, 1, 0, 1, 1];
      const hitGain = [1.53, 0.47, 0.74, 0.87, 1.06, 1.23, 0.49, 0.28];
      const arrival = [0, 1.105, 2, 3, 4.105, 5, 6.105, 7.105];
      function resonance(hz2, ms) {
        const a = 2 * Math.PI * hz2 / fs, d = Math.exp(-1e3 / (ms * fs));
        const re = d * Math.cos(a), im = d * Math.sin(a);
        let x = 0, y = 0;
        return (impulse) => {
          x += impulse;
          const nx = x * re - y * im;
          y = x * im + y * re;
          x = nx;
          return y;
        };
      }
      const rearBody = resonance(72, 12), pipeA = resonance(119, 9.5), pipeB = resonance(142, 9.1);
      const bark = resonance(226, 6.4), neck = resonance(335, 4.6);
      const cover2 = c(33e-5), blockDC = c(54e-4), pulseTail = c(0.044);
      const rush = band(215, 1.85), chuff = band(361, 2.1), shell = band(493, 2.4);
      const attack = c(17e-4), decay = c(0.012), unwind = c(0.16);
      let exhaust = 0.68, port = 0, previousAngle = -1, tail1 = 0, tail2 = 0, dc = 0;
      let rollOff = 0, env = 0, envSmooth = 0, over = 0;
      let exhaustSeed = 8721163;
      function tailpipe(theta2, hz2, load2, rumble2, unload, puff, random) {
        const a = theta2 * (8 / N);
        if (a < previousAngle) port = 0;
        previousAngle = a;
        let A = 0, B = 0;
        if (port < 8 && a >= arrival[port]) {
          const idle = clamp2((117 - hz2) / 68);
          const level = (0.63 + 0.99 * load2 + 0.6 * rumble2 + 0.88 * rollOff) * Math.sqrt(54 / (hz2 + 10));
          const beat = port === 0 ? 1.31 : port === 5 ? 1.08 : port === 4 ? 0.74 : 0.56;
          const hit = hitGain[port] * level * (1 + (0.12 + 0.14 * idle) * random + 0.083 * puff) * (1 + (beat - 1) * (0.35 + 0.65 * idle));
          if (banks[port]) B = hit;
          else A = hit;
          env += hit * (port === 0 ? 1.55 : port === 5 ? 1.29 : 0.6);
          port++;
        }
        const body = rearBody(A + 0.79 * B), first = pipeA(A + 0.18 * B), second = pipeB(B + 0.17 * A);
        const wall = bark(A + 0.52 * B), edge = neck(0.68 * A + B);
        over += unwind * (load2 - over);
        rollOff += pulseTail * (Math.max(unload, over - load2) - rollOff);
        env -= decay * env;
        envSmooth += attack * (env - envSmooth);
        exhaustSeed = Math.imul(exhaustSeed, 1664525) + 1013904223 | 0;
        const air = exhaustSeed / 2147483648;
        const breath2 = (0.13 * rush(air) + 0.077 * chuff(air) + 0.049 * shell(air)) * (1 + 0.7 * rollOff) * envSmooth;
        const pressure = 0.81 * body + 0.73 * first + 0.67 * second + (0.56 + 0.27 * load2 + 0.41 * rollOff) * wall + (0.34 + 0.16 * load2) * edge + breath2;
        tail1 += cover2 * (pressure - tail1);
        tail2 += cover2 * (tail1 - tail2);
        dc += blockDC * (tail2 - dc);
        const portPressure = tail2 - dc;
        return 0.263 * portPressure / Math.sqrt(1 + 0.47 * portPressure * portPressure);
      }
      function tone(lo, hi) {
        const a = 1 - Math.exp(-2 * Math.PI * lo / fs), b = 1 - Math.exp(-2 * Math.PI * hi / fs);
        let bottom = 0, body = 0, B = 1, M = 1, T2 = 1, tB = 1, tM = 1, tT = 1;
        function eq(x) {
          bottom += a * (x - bottom);
          body += b * (x - body);
          B += fast * (tB - B);
          M += fast * (tM - M);
          T2 += fast * (tT - T2);
          return B * bottom + M * (body - bottom) + T2 * (x - body);
        }
        eq.set = (l, m, h2) => {
          tB = 10 ** ((l || 0) / 20);
          tM = 10 ** ((m || 0) / 20);
          tT = 10 ** ((h2 || 0) / 20);
        };
        return eq;
      }
      function chamber(times) {
        const buf = times.map((t) => new Float32Array(Math.round(fs * t)));
        const idx = new Uint32Array(4), fb = new Float64Array(4), tap = new Float64Array(4);
        let tone2 = 0.25, targetTone = 0.25, wet = 0, wetTarget = 0, sub = 0, prevTime = -1;
        function tail3(x) {
          wet += fast * (wetTarget - wet);
          tone2 += slow * (targetTone - tone2);
          sub += 0.011 * (x - sub);
          const y = (x - sub) * 0.37;
          for (let i = 0; i < 4; i++) tap[i] += tone2 * (buf[i][idx[i]] - tap[i]);
          const a = tap[0], b = tap[1], d = tap[2], e = tap[3];
          buf[0][idx[0]] = y + 0.5 * fb[0] * (a + b + d + e);
          buf[1][idx[1]] = y + 0.5 * fb[1] * (a - b + d - e);
          buf[2][idx[2]] = -y + 0.5 * fb[2] * (a + b - d - e);
          buf[3][idx[3]] = y + 0.5 * fb[3] * (a - b - d + e);
          for (let i = 0; i < 4; i++) if (++idx[i] === buf[i].length) idx[i] = 0;
          tail3.left = wet * (a + 0.58 * b - 0.68 * d - 0.32 * e);
          tail3.right = wet * (b + 0.58 * a - 0.68 * e - 0.32 * d);
        }
        tail3.set = (w2, t, damp2) => {
          wetTarget = clamp2(w2 / 100);
          targetTone = 1 - Math.exp(-2 * Math.PI * (7800 * Math.pow(0.075, damp2 / 100)) / fs);
          if (t === prevTime) return;
          prevTime = t;
          for (let i = 0; i < 4; i++) fb[i] = Math.pow(1e-3, buf[i].length / (fs * Math.max(0.1, t)));
        };
        return tail3;
      }
      const eqMotor = tone(135, 1150), eqPipe = tone(100, 480);
      const motorRoom = chamber([0.0117, 0.0161, 0.0197, 0.0269]);
      const pipeRoom = chamber([0.0157, 0.0213, 0.0271, 0.0337]);
      const detectionRate = c(0.014);
      let energy = 0, duck = 1, want = 1, controlClock = 0, motorVolume = 1;
      function saturate(x) {
        const a = Math.abs(x);
        return a < 0.67 ? x : Math.sign(x) * (0.67 + 0.3 * Math.tanh((a - 0.67) / 0.3));
      }
      let cutoffG = 0, amount = 0, left1 = 0, left2 = 0, right1 = 0, right2 = 0;
      const transition = c(8e-3);
      function master(left, right, set, reset) {
        const cutoff = Math.max(300, Math.min(2e4, fs * 0.475, Number(set.masterCutHz) || 4200));
        const target = Math.tan(Math.PI * cutoff / fs), active = set.masterLP ?? 1 ? 1 : 0;
        if (reset || !cutoffG) {
          cutoffG = target;
          amount = active;
          left1 = left2 = right1 = right2 = 0;
        }
        for (let i = 0; i < left.length; i++) {
          cutoffG += fast * (target - cutoffG);
          amount += transition * (active - amount);
          if (Math.abs(amount - active) < 1e-7) amount = active;
          const g = cutoffG, a = 1 / (1 + g * (g + Math.SQRT2)), b = a * g, d = b * g;
          const x = left[i], y = right[i];
          const l = x - left2, r = y - right2;
          const vL = a * left1 + b * l, vR = a * right1 + b * r;
          const outL = left2 + b * left1 + d * l, outR = right2 + b * right1 + d * r;
          left1 = 2 * vL - left1;
          left2 = 2 * outL - left2;
          right1 = 2 * vR - right1;
          right2 = 2 * outR - right2;
          if (amount) {
            left[i] = Math.max(-1, Math.min(1, x + amount * (outL - x)));
            right[i] = Math.max(-1, Math.min(1, y + amount * (outR - y)));
          }
        }
      }
      function read(table, i, q) {
        return table[i] + q * (table[i + 1] - table[i]);
      }
      // Inline-4 1.2L synthesizer adapted from GitPolyakoff/severny-les (mod/kopeyka, c5b2475)
      let crank = 0, port2101 = 0, strike = 0, charge = 0, tappet = 0, pop = 0, previousGas = 0;
      let motor2101 = 0, tail2101 = 0;
      const cylinderGain = [1, 0.957, 1.022, 0.982];
      const runner4 = band(138, 2.4), silencer4 = band(84, 2), collector4 = band(242, 3.8), chain4 = band(2380, 1.4), carb4 = band(730, 1.8);
      const pipeBuffer = new Float32Array(Math.max(16, Math.round(fs * 0.0064)));
      let pipeIndex = 0, pipeFilter = 0;
      function four(hz4, load4, rumble4, n4, b4, f4, wander4, cut4) {
        const idle4 = Math.max(0, 1 - hz4 / 65);
        crank += hz4 / fs * (1 + 0.008 * idle4 * Math.sin(6.283 * crank) + 0.003 * wander4);
        if (crank >= 1) {
          crank -= 1;
          port2101 = (port2101 + 1) % 4;
          strike = cylinderGain[port2101] * (1 + (0.024 + 0.05 * idle4) * n4);
          tappet = 0.75 + 0.21 * f4;
          if (previousGas - load4 > 0.024 && hz4 > 76 && n4 > 0.3) pop = 0.38;
          previousGas = load4;
        }
        strike *= Math.exp(-1 / (fs * 0.0018));
        tappet *= Math.exp(-1 / (fs * 0.00068));
        pop *= Math.exp(-1 / (fs * 0.012));
        const phi4 = 6.283185307 * (port2101 + crank);
        const a4 = 0.29 + 0.68 * load4 + 0.22 * rumble4;
        const impulse4 = (strike - 0.0018 * hz4) * a4 * (1 - 0.64 * cut4);
        charge += 0.13 * (impulse4 - charge);
        const induction4 = carb4(n4) * (0.004 + 0.028 * load4) * (0.47 + strike);
        const valves4 = chain4(b4) * (0.003 + 0.019 * tappet) * (0.6 + hz4 / 175);
        const firing4 = 0.18 * Math.sin(phi4 - 0.35) + 0.12 * Math.sin(phi4 * 2 + 0.32) + 0.054 * Math.sin(phi4 * 3 + 0.74) + 0.025 * Math.sin(phi4 * 0.5);
        const echo4 = pipeBuffer[pipeIndex];
        pipeFilter += 0.19 * (echo4 - pipeFilter);
        pipeBuffer[pipeIndex] = charge + 0.42 * pipeFilter + pop * f4;
        pipeIndex = (pipeIndex + 1) % pipeBuffer.length;
        motor2101 = a4 * firing4 + 0.016 * runner4(charge) + 0.012 * collector4(impulse4) + induction4 + valves4;
        tail2101 = 0.145 * Math.tanh(2.7 * pipeFilter) + 0.009 * silencer4(echo4) + 0.032 * pop * n4;
      }
      function render(left, right, s) {
        const isInline4 = s.engineType === "inline4";
        const aim = isInline4 ? Math.max(27, Math.min(230, s.rpm / 30)) : Math.max(39, Math.min(340, s.rpm / 20));
        const power = s.gas * (1 - 0.88 * s.cut) * (1 - 0.9 * s.brake);
        const v = Math.min(1.3, s.speed / 26);
        const exhaustTarget = clamp2(s.exhaust ?? 0.68);
        const set = s.mix || {}, resetMaster = s.reset;
        eqMotor.set(set.engineBass, set.engineMid, set.engineTreble);
        eqPipe.set(set.exhaustBass, set.exhaustMid, set.exhaustTreble);
        motorRoom.set(set.engineWet ?? 6, set.engineDecay ?? 0.32, set.engineDamp ?? 58);
        pipeRoom.set(set.exhaustWet ?? 13, set.exhaustDecay ?? 0.54, set.exhaustDamp ?? 64);
        const vol = (set.engineLevel ?? 100) * 0.01;
        const threshold = set.trigger ?? -28, ratio = 1 - 1 / (set.ratio ?? 2.5);
        const limit = set.depth ?? 5, attackDuck = c((set.attack ?? 24) * 1e-3), releaseDuck = c((set.release ?? 230) * 1e-3);
        if (s.reset) {
          motorVolume = vol;
          energy = 0;
          duck = want = 1;
          hz = aim;
          load = power;
          rumble = power;
          speed = v;
          slip = s.slip;
          L = R = 0;
          exhaust = exhaustTarget;
          clack = thump = prevHit = 0;
          gear = s.gear;
          s.reset = false;
        }
        if (s.gear !== gear) {
          gear = s.gear;
          clack = 0.8;
        }
        if (!s.impacts && s.impact > prevHit + 0.01) thump = Math.max(thump, s.impact);
        prevHit = s.impact;
        for (let i = 0; i < left.length; i++) {
          const n = noise(), b = noise(), r = noise(), f = noise();
          hz += toHz * (aim - hz);
          load += (power > load ? open : close) * (power - load);
          rumble += hang * (load - rumble);
          flutter += fast * (s.cut - flutter);
          speed += slow * (v - speed);
          slip += slow * (s.slip - slip);
          rough += slow * (s.rough - rough);
          snow += slow * (s.snow - snow);
          roadLevel2 += fast * (s.road - roadLevel2);
          L += (s.l > L ? open : tail) * (s.l - L);
          R += (s.r > R ? open : tail) * (s.r - R);
          const pitchScale = s.pitch || 1;
          const rpmLoad = clamp2((hz * pitchScale - 46) / 120), running = clamp2((hz * pitchScale - 42) / 35);
          const instability = 0.63 * wander(n), puff = buffet(r);
          let block;
          if (isInline4) {
            four(hz, load, rumble, n, b, f, instability, s.cut);
            block = motor2101;
          } else {
            const cycle = hz * pitchScale * (1 + (28e-4 + 31e-4 * (1 - running)) * instability);
            theta += cycle * (N / 6 / fs);
            if (theta >= N) theta -= N;
            while (index > 0 && fit[index][0] > hz) index--;
            while (index < fit.length - 2 && fit[index + 1][0] < hz) index++;
            const h2 = theta | 0, m = theta - h2, j = index + 1, w2 = (hz - fit[index][0]) / (fit[j][0] - fit[index][0]);
            const bass = read(low[index], h2, m) * (1 - w2) + read(low[j], h2, m) * w2;
            const treble = read(high[index], h2, m) * (1 - w2) + read(high[j], h2, m) * w2;
            const sub = read(breath[index], h2, m) * (1 - w2) + read(breath[j], h2, m) * w2;
            const torque = 0.2 + 0.145 * running + 0.28 * rumble + 0.345 * load;
            const pressure = (0.7 + 0.3 * running) * (0.16 + 0.27 * rumble + 0.57 * load);
            const inletAir = inlet(n), combustion = fire(b), timing = valve(f);
            const growl = clamp2(0.24 + rpmLoad * 0.66 + speed * 0.23);
            const smooth = clamp2((hz - 85) / 112);
            const air = pressure * (0.02 * combustion + 0.021 * lowAir(n) + 0.021 * growl * inletAir + (3e-3 + 4e-3 * rpmLoad) * timing) * (1 + 1.12 * bass + 1.35 * treble);
            const airG = 1 - Math.exp(-6.28318 * (1180 + 2300 * smooth) / fs);
            smoothed += airG * (air - smoothed);
            next += airG * (smoothed - next);
            block = torque * (bass + sub * (0.9 * speed - 0.12)) * (1 + 0.042 * puff + 0.049 * instability) + 1.1 * treble * torque * (0.47 + 0.53 * load) * (0.98 + 0.072 * instability) + next;
          }
          const unload = Math.max(0, rumble - load);
          const mechanical = (0.026 * clack + 9e-3 * flutter) * box(b) + (0.039 * clack + (0.127 - 0.052 * exhaust) * unload + 0.125 * thump) * rattle(r);
          clack *= 1 - open;
          thump *= 1 - slow;
          const wheel = 0.069 * speed + 8e-3 * slip + 0.024 * snow;
          const body = chassis(r) * (3e-3 + 0.035 * speed + 0.017 * slip + 0.041 * rough + 0.018 * snow + 0.011 * rumble + 0.085 * unload);
          const road = (body + wheel * (0.42 * roll(r) + 0.19 * tyre(n)) + (4e-3 * speed * speed + 6e-3 * slip + 4e-3 * snow) * hiss(b)) * (1 + 0.1 * puff);
          const blend = 7e-4 * speed + 14e-4 * slip;
          const snowL = (blend + 0.06 * L) * (0.75 * powderL(f) + 0.38 * gravelL(f));
          const snowR = (blend + 0.06 * R) * (0.75 * powderR(r) + 0.38 * gravelR(r));
          exhaust += open * (exhaustTarget - exhaust);
          const tailSound = isInline4 ? tail2101 : tailpipe(theta, hz, load, rumble, unload, puff, f);
          const pipe = exhaust * eqPipe(tailSound);
          energy += detectionRate * (pipe * pipe - energy);
          if ((controlClock++ & 15) === 0) {
            const above = 10 * Math.log10(energy + 1e-12) - threshold;
            const knee = above >= 2 ? above : above <= -2 ? 0 : (above + 2) * (above + 2) / 8;
            want = 10 ** (-Math.min(limit, ratio * knee) / 20);
          }
          duck += (want < duck ? attackDuck : releaseDuck) * (want - duck);
          motorVolume += fast * (vol - motorVolume);
          const drive = eqMotor(block + mechanical) * motorVolume * duck;
          motorRoom(drive);
          pipeRoom(pipe);
          const motor = drive + pipe;
          const echo = delay[pos];
          delay[pos] = motor;
          if (++pos === delay.length) pos = 0;
          lp += 0.165 * (echo - lp);
          lp2 += 0.12 * (lp - lp2);
          const stereo = 0.067 * (lp - lp2);
          const dry = 0.96 * motor + 0.068 * lp + road * roadLevel2;
          windEnv += slow * ((s.wind || 0) - windEnv);
          const turboTarget = (s.turboWhine || 0) * load * rpmLoad;
          turboEnv += fast * (turboTarget - turboEnv);
          let turboSig = 0;
          if (turboEnv > 0.002) {
            turboPhase += 6.28318 * (1350 + 2350 * rpmLoad + 550 * load) / fs;
            if (turboPhase > 6.28318) turboPhase -= 6.28318;
            turboSig = Math.sin(turboPhase) * turboEnv * 0.014;
          }
          const windGain = windEnv * (0.048 + 0.032 * puff);
          const howlL = windGain * (0.72 * windLowL(f) + 0.34 * windHighL(r));
          const howlR = windGain * (0.72 * windLowR(r) + 0.34 * windHighR(f));
          const a = dry + stereo + motorRoom.left + pipeRoom.left + roadLevel2 * (snowL + 0.23 * snowR) + howlL + turboSig;
          const d = dry - stereo + motorRoom.right + pipeRoom.right + roadLevel2 * (snowR + 0.23 * snowL) + howlR + turboSig;
          softL += shelf * (a - softL);
          airL += shelf * (softL - airL);
          softR += shelf * (d - softR);
          airR += shelf * (softR - airR);
          left[i] = saturate(airL);
          right[i] = saturate(airR);
        }
        if (render.impactFx) render.impactFx(left, right, s, resetMaster);
        if (render.waveFx) render.waveFx(left, right, s, resetMaster);
        master(left, right, set, resetMaster);
        if (render.wiperFx) render.wiperFx(left, right, s, resetMaster);
        render.reduction = -20 * Math.log10(duck);
        render.detector = 10 * Math.log10(energy + 1e-12);
      }
      return render;
    }
    function driveSoundState(c, road, reset = false, blockSeconds = 0) {
      const v = Math.abs(c.speed), spd = Math.min(1, v / 6), t = c.wheels;
      let dirt = 0, scrub = 0;
      for (let i = 0; i < 4; i++) {
        const w2 = t[i];
        dirt += w2.deep;
        scrub += Math.min(1, Math.abs(w2.slip) * 0.78 + Math.abs(w2.lat) * 1.32);
      }
      const wave = lanternBend(c.distance);
      const g = glassSolver;
      const age = g ? c.t - blockSeconds - g.start : Infinity;
      const wiper = g && c.t > 0 && age < 1.64 ? { start: g.start, age, index: g.strokeIndex, gap: g.start - g.previous } : null;
      return {
        impacts: activeImpacts(c, blockSeconds),
        wiper,
        wave,
        waveClock: wave ? c.t + rallySeed % 10007 * 0.137 : 0,
        rpm: c.rpm,
        gear: c.gear,
        gas: c.crashing ? 0 : c.gas,
        brake: c.brake,
        cut: c.shift < 0 ? 0 : Math.exp(-(((c.shift - 0.46) / 0.196) ** 2)),
        speed: v,
        rough: Math.min(1, Math.abs(c.rough) * 110) * spd,
        slip: Math.min(1, scrub * 0.29) * spd,
        snow: 0.25 * dirt * spd,
        l: Math.min(1, c.sprayL),
        r: Math.min(1, c.sprayR),
        impact: Math.min(1, c.impact),
        road,
        reset
      };
    }
    function inCarAudio(read, notify) {
      const studioMixer = false;
      const byId = (id) => document.getElementById(id);
      const key = "sever2500.audio.";
      const saved = (k, d) => {
        try {
          return localStorage.getItem(key + k) ?? d;
        } catch {
          return d;
        }
      };
      const save = (k, n) => {
        try {
          localStorage.setItem(key + k, n);
        } catch {
        }
      };
      const button = byId("motor"), menu = byId("soundMode");
      let context = null, node = null, mix2 = null, init = null, last = null, latest = null, clean = true, quiet = 0;
      let muted = saved("mute", "0") === "1", preview = "", since = 0, stamp = 0, crashTailUntil = 0, crashTailTimer = 0;
      const settings = {}, sliders = [], tabs = {}, controls = byId("mixControls");
      let mixDirty = true, waveReady = false;
      const idle = byId("testIdle"), gas = byId("testGas"), rpmLabel = byId("mixRPM");
      const bar = byId("duckBar"), reading = byId("duckValue");
      const decimal = (n, d = 0) => n.toFixed(d).replace(".", ",");
      function switchTab(name) {
        for (const [k, panel] of Object.entries(tabs)) {
          panel.hidden = name !== k;
          byId("audioTab" + k).setAttribute("aria-pressed", String(name === k));
        }
        controls.scrollTop = 0;
      }
      function show() {
        if (!studioMixer) {
          controls.scrollTop = 0;
          byId("volume").focus({ preventScroll: true });
          return;
        }
        switchTab("Mix");
        byId("audioTabMix").focus({ preventScroll: true });
      }
      function add(parent, tag, cls = "", text = "") {
        const el = document.createElement(tag);
        el.className = cls;
        el.textContent = text;
        parent.appendChild(el);
        return el;
      }
      function range(parent, id, label, home, lo = 0, hi = 100, step = 1, suffix = "%", signed = false) {
        const row = add(parent, "div", "mixRange"), caption = add(row, "label", "", label);
        caption.htmlFor = id;
        const el = add(row, "input"), out = add(row, "output");
        el.type = "range";
        el.min = lo;
        el.max = hi;
        el.step = step;
        el.id = id;
        el.defaultValue = home;
        el.title = "\u0414\u0432\u043E\u0439\u043D\u043E\u0439 \u0449\u0435\u043B\u0447\u043E\u043A \u0434\u043B\u044F \u0441\u0431\u0440\u043E\u0441\u0430";
        out.id = id + "Value";
        out.setAttribute("for", id);
        const v = Number(saved(id, home));
        el.value = Number.isFinite(v) ? v : home;
        const pct = (v2) => 100 * (v2 - lo) / (hi - lo) + "%";
        el.style.setProperty("--home", pct(home));
        const update = () => {
          const x = el.valueAsNumber;
          if (x !== settings[id]) {
            settings[id] = x;
            mixDirty = true;
            if (studioMixer && settings.release != null && byId("mixCaption")) byId("mixCaption").textContent = "\u041C\u043E\u0442\u043E\u0440 " + settings.engineLevel + "% \xB7 \u0412\u044B\u0445\u043B\u043E\u043F " + settings.exhaust + "%";
          }
          const val = (signed && x > 0 ? "+" : "") + decimal(x, step === 0.01 ? 2 : step < 1 ? 1 : 0) + suffix;
          out.value = val;
          el.setAttribute("aria-valuetext", val);
          el.style.setProperty("--level", pct(x));
        };
        el.oninput = () => {
          update();
          save(id, el.value);
          adjust();
          sync();
        };
        el.ondblclick = () => {
          el.value = home;
          el.oninput();
        };
        if (studioMixer) sliders.push(() => {
          el.value = home;
          update();
          save(id, el.value);
        });
        update();
      }
      function setupPlayer() {
        const panel = byId("audioPanel");
        for (const el of panel.querySelectorAll("#soundMode,#resetAudio,.listen,nav,#saveMixBox")) el.remove();
        const list = add(controls, "div", "cameraRanges");
        list.id = "mixMix";
        range(list, "volume", "\u041E\u0431\u0449\u0430\u044F \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C", 80);
        range(list, "surface", "\u041A\u043E\u043B\u0451\u0441\u0430 \u0438 \u0441\u043D\u0435\u0433", 41);
        range(list, "engineLevel", "\u041C\u043E\u0442\u043E\u0440", 0);
        range(list, "exhaust", "\u0412\u044B\u0445\u043B\u043E\u043F", 78);
        settings.masterLP = saved("masterLP", "1") === "0" ? 0 : 1;
        const mixValues = {
          masterCutHz: [4200, 300, 2e4],
          engineBass: [0, -12, 12],
          engineMid: [4.5, -12, 12],
          engineTreble: [0.5, -12, 12],
          engineWet: [6, 0, 100],
          engineDecay: [0.32, 0.1, 2.5],
          engineDamp: [58, 0, 100],
          exhaustBass: [11.5, -12, 12],
          exhaustMid: [-12, -12, 12],
          exhaustTreble: [-12, -12, 12],
          exhaustWet: [35, 0, 100],
          exhaustDecay: [0.54, 0.1, 2.5],
          exhaustDamp: [95, 0, 100],
          depth: [8.5, 0, 15],
          trigger: [-20, -48, -8],
          ratio: [2.5, 1, 10],
          attack: [24, 2, 160],
          release: [230, 40, 1200]
        };
        for (const [id, [home, lo, hi]] of Object.entries(mixValues)) {
          const value = Number(saved(id, home));
          settings[id] = Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : home;
        }
      }
      function setupMixer() {
        for (const name of ["Mix", "Motor", "Exhaust", "Side"]) {
          const tab = byId("audioTab" + name), panel = tabs[name] = add(controls, "div", "cameraRanges");
          panel.id = "mix" + name;
          tab.setAttribute("aria-controls", panel.id);
          panel.setAttribute("aria-labelledby", tab.id);
          tab.onclick = () => switchTab(name);
        }
        range(tabs.Mix, "volume", "\u041E\u0431\u0449\u0430\u044F \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C", 80);
        range(tabs.Mix, "surface", "\u041A\u043E\u043B\u0451\u0441\u0430 \u0438 \u0441\u043D\u0435\u0433", 80);
        const section = add(tabs.Mix, "section", "masterSection"), head = add(section, "div", "masterHead");
        add(head, "strong", "", "\u0421\u0440\u0435\u0437 \u0432\u044B\u0441\u043E\u043A\u0438\u0445 \u0447\u0430\u0441\u0442\u043E\u0442");
        const bypass = add(head, "button");
        bypass.id = "masterLP";
        bypass.title = "\u0421\u0440\u0430\u0432\u043D\u0438\u0442\u044C \u0441 \u0438\u0441\u0445\u043E\u0434\u043D\u044B\u043C \u0437\u0432\u0443\u043A\u043E\u043C";
        bypass.setAttribute("aria-label", "\u0421\u0440\u0435\u0437 \u0432\u044B\u0441\u043E\u043A\u0438\u0445 \u0447\u0430\u0441\u0442\u043E\u0442 \u043D\u0430 \u043E\u0431\u0449\u0435\u043C \u0432\u044B\u0445\u043E\u0434\u0435");
        settings.masterLP = saved("masterLP", "1") === "0" ? 0 : 1;
        const graph = add(section, "div", "masterGraph");
        graph.title = "\u0414\u0432\u0438\u0433\u0430\u0439 \u0442\u043E\u0447\u043A\u0443 \u0432\u043B\u0435\u0432\u043E \u0438 \u0432\u043F\u0440\u0430\u0432\u043E. \u0414\u0432\u043E\u0439\u043D\u043E\u0439 \u0449\u0435\u043B\u0447\u043E\u043A \u0432\u0435\u0440\u043D\u0451\u0442 4 200 \u0413\u0446";
        graph.innerHTML = '<svg viewBox="0 0 456 100" aria-hidden="true"><defs><linearGradient id="masterShade" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#ffb574" stop-opacity=".25"/><stop offset="100%" stop-color="#ffb574" stop-opacity=".035"/></linearGradient></defs><g id="masterGrid"></g><path id="masterArea" fill="url(#masterShade)"/><path id="masterCurve" fill="none"/><path id="masterNeedle" stroke-dasharray="2 3"/><circle id="masterDot" r="4.6" stroke-width="1.5"/></svg>';
        const chart = graph.firstElementChild, grid = byId("masterGrid");
        const left = 38, right = 444, top = 13, bottom = 76;
        const hzToX = (hz) => left + Math.log2(hz / 125) / Math.log2(2e4 / 125) * (right - left);
        const steps = [125, 250, 500, 1e3, 2e3, 4e3, 8e3, 16e3];
        let ticks = "";
        for (const f of steps) {
          const x = hzToX(f);
          ticks += '<path d="M' + x + ' 7V76"/><text x="' + x + '" y="93" text-anchor="middle">' + (f < 1e3 ? f : f / 1e3 + "\u043A") + "</text>";
        }
        for (const db of [0, 12, 24]) {
          const y = top + db / 24 * (bottom - top);
          ticks += '<path d="M38 ' + y + 'H444"/><text x="29" y="' + (y + 3.5) + '" text-anchor="end">' + (db ? "\u2212" + db : "0 \u0434\u0411") + "</text>";
        }
        grid.innerHTML = ticks;
        range(section, "masterCutHz", "\u0427\u0430\u0441\u0442\u043E\u0442\u0430 \u0441\u0440\u0435\u0437\u0430", 4200, 300, 2e4, 10, " \u0413\u0446");
        const frequency = byId("masterCutHz");
        function plot() {
          const hz = settings.masterCutHz, fs = context?.sampleRate || 48e3;
          const active = settings.masterLP;
          bypass.setAttribute("aria-pressed", String(!!active));
          bypass.textContent = active ? "\u0412\u043A\u043B." : "\u0412\u044B\u043A\u043B.";
          section.classList.toggle("direct", !active);
          const pole = Math.tan(Math.PI * Math.min(hz / fs, 0.475));
          function yAt(f) {
            const n = Math.tan(Math.PI * Math.min(f / fs, 0.4999)) / pole;
            return top + Math.min(1, 10 * Math.log10(1 + n ** 4) / 24) * (bottom - top);
          }
          let path = "";
          for (let x2 = left; x2 <= right; x2 += 2) {
            const f = 125 * (2e4 / 125) ** ((x2 - left) / (right - left));
            path += (x2 === left ? "M" : "L") + x2 + " " + yAt(f).toFixed(2);
          }
          byId("masterArea").setAttribute("d", path + "V76H38Z");
          byId("masterCurve").setAttribute("d", path);
          const x = hzToX(hz);
          byId("masterNeedle").setAttribute("d", "M" + x + " " + yAt(hz) + "V76");
          byId("masterDot").setAttribute("cx", x);
          byId("masterDot").setAttribute("cy", yAt(hz));
          byId("masterCutHzValue").value = hz.toLocaleString("ru-RU") + " \u0413\u0446";
        }
        const updateFrequency = frequency.oninput;
        frequency.oninput = () => {
          updateFrequency();
          plot();
        };
        function shiftFrequency(e) {
          const bounds = chart.getBoundingClientRect();
          const x = (e.clientX - bounds.left) / bounds.width * 456;
          const raw = 125 * (2e4 / 125) ** ((x - left) / (right - left));
          frequency.value = Math.min(2e4, Math.max(300, Math.round(raw / 10) * 10));
          frequency.oninput();
        }
        graph.onpointerdown = (e) => {
          if (e.button !== 0) return;
          graph.setPointerCapture(e.pointerId);
          shiftFrequency(e);
        };
        graph.onpointermove = (e) => {
          if (graph.hasPointerCapture(e.pointerId)) shiftFrequency(e);
        };
        graph.ondblclick = () => frequency.ondblclick();
        bypass.onclick = () => {
          settings.masterLP = 1 - settings.masterLP;
          mixDirty = true;
          save("masterLP", settings.masterLP);
          plot();
          sync();
        };
        sliders.push(() => {
          settings.masterLP = 1;
          mixDirty = true;
          save("masterLP", 1);
          plot();
        });
        plot();
        add(tabs.Mix, "p", "", "\u0424\u0438\u043B\u044C\u0442\u0440 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 \u043D\u0430 \u0432\u0441\u044E \u0438\u0433\u0440\u0443 \u0438 \u0437\u0430\u043F\u0438\u0441\u044C MP4. \u0421\u0434\u0432\u0438\u043D\u044C \u0442\u043E\u0447\u043A\u0443 \u0432\u043B\u0435\u0432\u043E, \u0447\u0442\u043E\u0431\u044B \u043F\u0440\u0438\u0433\u043B\u0443\u0448\u0438\u0442\u044C \u0432\u0435\u0440\u0445. \u0412\u043A\u043B\u044E\u0447\u0438 \xAB\u041F\u043E\u0434 \u0433\u0430\u0437\u043E\u043C\xBB \u0434\u043B\u044F \u0441\u0440\u0430\u0432\u043D\u0435\u043D\u0438\u044F.");
        add(tabs.Mix, "p", "", "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u044E\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438. \u0414\u0432\u043E\u0439\u043D\u043E\u0439 \u0449\u0435\u043B\u0447\u043E\u043A \u0441\u0431\u0440\u0430\u0441\u044B\u0432\u0430\u0435\u0442 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u044B\u0439 \u0440\u0435\u0433\u0443\u043B\u044F\u0442\u043E\u0440.");
        for (const pipe of [false, true]) {
          const tab = pipe ? tabs.Exhaust : tabs.Motor, p = pipe ? "exhaust" : "engine";
          range(tab, pipe ? "exhaust" : "engineLevel", "\u0413\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C", pipe ? 68 : 100);
          add(tab, "h3", "", "\u042D\u043A\u0432\u0430\u043B\u0430\u0439\u0437\u0435\u0440");
          range(tab, p + "Bass", "\u041D\u0438\u0437\u043A\u0438\u0435", 0, -12, 12, 0.5, " \u0434\u0411", true);
          range(tab, p + "Mid", "\u0421\u0440\u0435\u0434\u043D\u0438\u0435", 0, -12, 12, 0.5, " \u0434\u0411", true);
          range(tab, p + "Treble", "\u0412\u044B\u0441\u043E\u043A\u0438\u0435", 0, -12, 12, 0.5, " \u0434\u0411", true);
          add(tab, "h3", "", "\u0420\u0435\u0432\u0435\u0440\u0431\u0435\u0440\u0430\u0446\u0438\u044F");
          range(tab, p + "Wet", "\u0423\u0440\u043E\u0432\u0435\u043D\u044C", pipe ? 13 : 6);
          range(tab, p + "Decay", "\u0417\u0430\u0442\u0443\u0445\u0430\u043D\u0438\u0435", pipe ? 0.54 : 0.32, 0.1, 2.5, 0.01, " \u0441");
          range(tab, p + "Damp", "\u0413\u043B\u0443\u0448\u0435\u043D\u0438\u0435 \u0412\u0427", pipe ? 64 : 58);
        }
        add(tabs.Side, "p", "", "\u041F\u043E\u043A\u0430 \u0432\u044B\u0445\u043B\u043E\u043F \u0437\u0432\u0443\u0447\u0438\u0442 \u0432\u044B\u0448\u0435 \u043F\u043E\u0440\u043E\u0433\u0430, \u043C\u043E\u0442\u043E\u0440 \u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u0441\u044F \u0442\u0438\u0448\u0435. \u041F\u043E\u0441\u0442\u0430\u0432\u044C \u0433\u043B\u0443\u0431\u0438\u043D\u0443 \u043D\u0430 \u043D\u043E\u043B\u044C, \u0447\u0442\u043E\u0431\u044B \u043E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u044D\u0444\u0444\u0435\u043A\u0442.");
        range(tabs.Side, "depth", "\u0413\u043B\u0443\u0431\u0438\u043D\u0430", 5, 0, 15, 0.5, " \u0434\u0411");
        range(tabs.Side, "trigger", "\u041F\u043E\u0440\u043E\u0433", -28, -48, -8, 1, " \u0434\u0411");
        range(tabs.Side, "ratio", "\u0421\u0436\u0430\u0442\u0438\u0435", 2.5, 1, 10, 0.1, "\u2009\u2236\u20091");
        range(tabs.Side, "attack", "\u0410\u0442\u0430\u043A\u0430", 24, 2, 160, 1, " \u043C\u0441");
        range(tabs.Side, "release", "\u0412\u043E\u0437\u0432\u0440\u0430\u0442", 230, 40, 1200, 10, " \u043C\u0441");
        add(tabs.Side, "p", "", "\u041C\u0435\u043D\u044C\u0448\u0435 \u0430\u0442\u0430\u043A\u0430 \u2014 \u0431\u044B\u0441\u0442\u0440\u0435\u0435 \u0443\u0441\u0442\u0443\u043F\u0430\u0435\u0442 \u043C\u043E\u0442\u043E\u0440. \u0411\u043E\u043B\u044C\u0448\u0435 \u0432\u0440\u0435\u043C\u044F \u0432\u043E\u0437\u0432\u0440\u0430\u0442\u0430 \u2014 \u043F\u043B\u0430\u0432\u043D\u0435\u0435 \u043E\u043D \u0432\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u0442\u0441\u044F \u043F\u043E\u0441\u043B\u0435 \u0441\u0431\u0440\u043E\u0441\u0430 \u0433\u0430\u0437\u0430.");
        byId("resetAudio").onclick = () => {
          for (const restore of sliders) restore();
          adjust();
          sync();
        };
        const caption = byId("mixCaption"), hint = byId("mixHint");
        const describe = () => {
          caption.textContent = "\u041C\u043E\u0442\u043E\u0440 " + settings.engineLevel + "% \xB7 \u0412\u044B\u0445\u043B\u043E\u043F " + settings.exhaust + "%";
          hint.textContent = "\u0412\u0441\u0435 23 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0432 \u043E\u0434\u043D\u043E\u043C \u0444\u0430\u0439\u043B\u0435";
        };
        byId("audioPanel").addEventListener("input", describe);
        byId("resetAudio").addEventListener("click", describe);
        byId("masterLP").addEventListener("click", describe);
        describe();
        byId("saveMix").onclick = () => {
          const mix3 = { ...settings };
          if (Object.keys(mix3).length !== 23 || !Object.values(mix3).every(Number.isFinite)) {
            hint.textContent = "\u041D\u0435 \u0432\u0441\u0435 \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u044F \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B";
            return;
          }
          const data = JSON.stringify({ format: "severny-les-mix/1", version: 54, mix: mix3 }, null, 2);
          const link = add(byId("saveMixBox"), "a");
          const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
          link.href = url;
          link.download = "Minus-34-mix.json";
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 6e4);
          hint.textContent = "\u041F\u0440\u043E\u0432\u0435\u0440\u044C \u0444\u0430\u0439\u043B \u0432 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0430\u0445 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0430";
        };
        switchTab("Mix");
        return plot;
      }
      const drawFilter = studioMixer ? setupMixer() : setupPlayer();
      function labels() {
        button.setAttribute("aria-pressed", String(!muted));
        button.title = tr(muted ? "\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0437\u0432\u0443\u043A" : "\u0412\u044B\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0437\u0432\u0443\u043A") + " \xB7 M";
        button.setAttribute("aria-label", button.title);
        byId("motorWave").style.display = muted ? "none" : "";
        byId("motorMute").style.display = muted ? "" : "none";
        if (!studioMixer) return;
        menu.setAttribute("aria-pressed", String(!muted));
        menu.textContent = muted ? "\u0417\u0432\u0443\u043A \u0432\u044B\u043A\u043B." : "\u0417\u0432\u0443\u043A \u0432\u043A\u043B.";
        idle.setAttribute("aria-pressed", String(preview === "idle"));
        gas.setAttribute("aria-pressed", String(preview === "gas"));
      }
      function meter(db) {
        if (!studioMixer) return;
        const x = preview && last && Number.isFinite(db) ? Math.max(0, db) : 0;
        bar.style.transform = "scaleX(" + Math.min(1, x / 15) + ")";
        reading.value = (x >= 0.05 ? "\u2212" : "") + decimal(x, 1) + " \u0434\u0411";
      }
      let entryBuffer = null, entrySource = null;
      function stopEntry() {
        if (!entrySource) return;
        entrySource.stop(context.currentTime + 0.06);
        entrySource = null;
      }
      function enterRace() {
        if (window.pioneer.playing) return;
        if (!mix2 || muted || !settings.volume || document.hidden || read().mode !== "run") return;
        try {
          if (!entryBuffer) {
            entryBuffer = getCachedAudio().entryBuffer;
            if (!entryBuffer) {
              loadEntryBuffer(context).then((clip) => {
                if (clip && !entryBuffer && read().mode === "run" && !muted) {
                  entryBuffer = clip;
                }
              });
              return;
            }
          }
          stopEntry();
          const src = context.createBufferSource();
          src.buffer = entryBuffer;
          src.connect(mix2);
          src.onended = () => {
            src.disconnect();
            if (entrySource === src) entrySource = null;
          };
          src.start();
          entrySource = src;
        } catch (error2) {
          console.warn("Race entry audio unavailable", error2);
        }
      }
      function adjust() {
        window.pioneer.mix(muted, settings.volume);
        if (!mix2) return;
        const { mode } = read();
        const tailOn = mode === "crash" && performance.now() < crashTailUntil;
        const g = (mode === "run" || tailOn || mode === "audio" && preview) && !muted && !document.hidden ? settings.volume * 0.01 : 0;
        if (g === last) return;
        last = g;
        mix2.gain.setTargetAtTime(g, context.currentTime, g ? 0.017 : mode === "crash" ? 0.18 : 9e-3);
        clearTimeout(quiet);
        if (!g) {
          stopEntry();
          meter(0);
          quiet = setTimeout(() => {
            if (!last && context.state === "running") context.suspend().catch(() => {
            });
          }, 160);
        } else if (context.state === "suspended") context.resume().catch(() => {
        });
      }
      function reset() {
        crashTailUntil = 0;
        clearTimeout(crashTailTimer);
        stopEntry();
        clean = true;
      }
      function fatalTail() {
        crashTailUntil = performance.now() + 1450;
        clearTimeout(crashTailTimer);
        sync();
        crashTailTimer = setTimeout(() => {
          crashTailUntil = 0;
          adjust();
        }, 1500);
      }
      function sync() {
        if (!node) return;
        const { car, mode } = read();
        adjust();
        if (!last) return;
        if (mode === "audio" && preview) {
          const now = performance.now(), t = (now - since) * 1e-3;
          const ramp = Math.min(1, t * 3), phase = t % 5.8;
          const power = preview === "gas" ? ramp * (phase < 3.75 ? 0.89 + 0.1 * Math.sin(phase * 2) : 0.035) : 0;
          const rpm = preview === "idle" ? 855 + 12 * Math.sin(t * 2.7) : 1400 + (phase < 3.75 ? 3800 * phase / 3.75 : 3800 * Math.exp(-(phase - 3.75) * 2.1));
          latest = { rpm, gas: power, gear: 1, brake: 0, cut: 0, speed: 0, slip: 0, snow: 0, rough: 0, l: 0, r: 0, impact: 0, road: 0, reset: clean, preview: true };
          if (now - stamp > 75) {
            stamp = now;
            rpmLabel.textContent = Math.round(rpm / 10) * 10 + " \u043E\u0431/\u043C\u0438\u043D";
          }
        } else if (mode === "run" && car) latest = driveSoundState(car, settings.surface * 0.01, clean);
        else if (mode === "crash" && performance.now() < crashTailUntil && car) {
          latest = driveSoundState(car, 0, clean);
          latest.rpm = 39;
          latest.gas = 0;
          latest.speed = 0;
          latest.slip = 0;
          latest.snow = 0;
          latest.rough = 0;
          latest.l = 0;
          latest.r = 0;
          latest.road = 0;
          latest.exhaust = 0;
        } else return;
        if (!waveReady && lastLantern && car && car.distance > lanternWaveStart - 620 && car.distance < 63300) {
          const pcm = getWavePCM();
          if (pcm) {
            if (node.port) node.port.postMessage({ waveLoop: pcm });
            else node.attachWave(pcm);
            waveReady = true;
          } else {
            loadWavePCM();
          }
        }
        latest.exhaust = settings.exhaust * 0.01 * (activeVehicle.synth.exhaustGain || 1);
        latest.pitch = activeVehicle.synth.pitch || 1;
        latest.turboWhine = activeVehicle.synth.turboWhine || 0;
        latest.engineType = activeVehicle.synth.engineType || "six";
        if (mode === "run" && car) {
          const speedF = Math.min(1, Math.abs(car.speed) / 28);
          const gustLFO = 0.62 + 0.38 * Math.sin(car.t * 0.85) * Math.sin(car.t * 0.31 + 0.9);
          latest.wind = Math.min(1, activeWeather.windStrength * gustLFO * (0.45 + 0.55 * speedF) + speedF * speedF * 0.28);
        } else {
          latest.wind = 0;
        }
        if (!node.port || mixDirty) latest.mix = settings;
        clean = false;
        if (node.port) {
          node.port.postMessage(latest);
          mixDirty = false;
        }
      }
      function failure() {
        muted = true;
        stop();
        labels();
        adjust();
        notify(tr("\u0417\u0432\u0443\u043A \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0432 \u044D\u0442\u043E\u043C \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435"));
      }
      async function start() {
        if (!context) {
          context = new AudioContext({ latencyHint: "interactive" });
          drawFilter?.();
          mix2 = context.createGain();
          mix2.gain.value = 0;
          mix2.connect(context.destination);
        }
        if (context.state !== "running") context.resume().catch(() => {
        });
        if (node || init) return;
        init = true;
        try {
          if (context.audioWorklet) {
            const code = "const createHits=(" + createImpactLayer.toString() + ");const createWipers=(" + createWiperLayer.toString() + ");const createWave=(" + createWaveLayer.toString() + ");const synth=(" + makeStraightSix.toString() + ');registerProcessor("winter-six",class extends AudioWorkletProcessor{constructor(){super();this.run=synth(sampleRate);this.port.onmessage=e=>{if(e.data.hitPCM){this.run.impactFx=createHits(sampleRate,e.data.hitPCM);return}if(e.data.wipers){this.run.wiperFx=createWipers(sampleRate,e.data.wipers);return}if(e.data.waveLoop){this.run.waveFx=createWave(sampleRate,e.data.waveLoop);return}if(this.s?.reset)e.data.reset=true;if(!e.data.mix)e.data.mix=this.s?.mix;this.s=e.data}}process(i,o){if(this.s){this.run(o[0][0],o[0][1],this.s);if(this.s.preview&&currentFrame%2048===0)this.port.postMessage(this.run.reduction)}return true}});';
            const local = location.protocol === "file:";
            const url = local ? "data:text/javascript;charset=utf-8," + encodeURIComponent(code) : URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
            try {
              await context.audioWorklet.addModule(url);
              node = new AudioWorkletNode(context, "winter-six", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
              const hitPcm = getImpactPCM();
              const wipPcm = getWiperPCM();
              if (hitPcm) node.port.postMessage({ hitPCM: hitPcm });
              else loadImpactPCM().then((pcm) => { if (pcm && node?.port) node.port.postMessage({ hitPCM: pcm }); });
              if (wipPcm) node.port.postMessage({ wipers: wipPcm });
              else loadWiperPCM().then((pcm) => { if (pcm && node?.port) node.port.postMessage({ wipers: pcm }); });
              node.onprocessorerror = failure;
              node.port.onmessage = (e) => meter(e.data);
            } catch {
              node = null;
            } finally {
              if (!local) URL.revokeObjectURL(url);
            }
          }
          if (!node) {
            const render = makeStraightSix(context.sampleRate);
            const hitPcm = getImpactPCM();
            const wipPcm = getWiperPCM();
            if (hitPcm) render.impactFx = createImpactLayer(context.sampleRate, hitPcm);
            else loadImpactPCM().then((pcm) => { if (pcm) render.impactFx = createImpactLayer(context.sampleRate, pcm); });
            if (wipPcm) render.wiperFx = createWiperLayer(context.sampleRate, wipPcm);
            else loadWiperPCM().then((pcm) => { if (pcm) render.wiperFx = createWiperLayer(context.sampleRate, pcm); });
            node = context.createScriptProcessor(1024, 0, 2);
            node.attachWave = (pcm) => {
              render.waveFx = createWaveLayer(context.sampleRate, pcm);
            };
            node.onaudioprocess = (e) => {
              const out = e.outputBuffer;
              if (latest) render(out.getChannelData(0), out.getChannelData(1), latest);
              if (latest?.preview) meter(render.reduction);
            };
          }
          node.connect(mix2);
          mixDirty = true;
          sync();
        } finally {
          init = null;
        }
      }
      function wake() {
        if (!muted && settings.volume && (!node || context.state !== "running")) start().catch(failure);
      }
      function stop() {
        if (!preview) return;
        preview = "";
        clean = true;
        rpmLabel.textContent = "\u2014 \u043E\u0431/\u043C\u0438\u043D";
        meter(0);
        labels();
        adjust();
      }
      function toggle() {
        muted = !muted;
        save("mute", muted ? "1" : "0");
        if (muted) stop();
        if (!muted && !settings.volume) {
          byId("volume").value = "80";
          byId("volume").oninput();
        }
        labels();
        clean = true;
        if (!muted && read().mode === "run") wake();
        adjust();
        sync();
      }
      function test(name) {
        if (preview === name) {
          stop();
          return;
        }
        if (muted) toggle();
        if (!settings.volume) {
          byId("volume").focus();
          return;
        }
        if (!preview) clean = true;
        preview = name;
        since = performance.now();
        stamp = 0;
        labels();
        wake();
        adjust();
        sync();
      }
      button.onclick = (e) => {
        e.currentTarget.blur();
        toggle();
      };
      if (studioMixer) {
        menu.onclick = button.onclick;
        idle.onclick = () => test("idle");
        gas.onclick = () => test("gas");
      }
      window.pioneer.stopEntry = stopEntry;
      window.pioneer.mix(muted, settings.volume);
      labels();
      return {
        wake,
        toggle,
        sync,
        reset,
        adjust,
        show,
        stop,
        labels,
        enterRace,
        fatalTail,
        dispose() {
          node?.disconnect();
          if (context && context.state !== "closed") context.close().catch(() => {
          });
        },
        preset: () => ({ ...settings })
      };
    }
    function radioTimeline() {
      const cues = [];
      let previous = null;
      return {
        cues,
        cut() {
          previous = null;
        },
        tick(tick) {
          const live = window.pioneer.captureMusic();
          if (live.audible) {
            if (!previous || previous.revision !== live.revision || previous.file !== live.file || previous.volume !== live.volume || previous.processed !== live.processed) {
              previous = {
                first: tick,
                last: tick,
                revision: live.revision,
                file: live.file,
                offset: live.position,
                volume: live.volume,
                processed: live.processed,
                settings: { ...live.settings }
              };
              cues.push(previous);
            }
            previous.last = tick + 1;
          } else previous = null;
          return live.display;
        }
      };
    }
    function movieStereo(cues, rate, signal) {
      if (!cues.length) return null;
      const perTick = rate / rideTickRate;
      const windowSize = rate * 8, fade = rate * 6e-3 | 0;
      let index = 0, decoded = null, file = null, buffer = null, start = 0, end = 0;
      const offline2 = (n) => new OfflineAudioContext(2, n, rate);
      async function render(cue, first) {
        if (file !== cue.file) {
          file = decoded = null;
          const bytes = await cue.file.arrayBuffer();
          signal.throwIfAborted();
          decoded = await offline2(1).decodeAudioData(bytes);
          file = cue.file;
        }
        signal.throwIfAborted();
        start = first;
        end = Math.min(cue.last * perTick, first + windowSize);
        const pos = cue.offset + (first - cue.first * perTick) / rate;
        const history2 = Math.floor(Math.min(0.18, pos) * rate);
        const ac = offline2(end - start + history2), src = ac.createBufferSource();
        src.buffer = decoded;
        if (cue.processed) {
          const fx2 = window.pioneer.cabinForMovie(ac, src);
          fx2.tune(cue.settings, false, true);
          fx2.volume(cue.volume, true);
        } else {
          const gain = ac.createGain();
          gain.gain.value = cue.volume;
          src.connect(gain);
          gain.connect(ac.destination);
        }
        src.start(0, Math.max(0, pos - history2 / rate));
        const rendered = await ac.startRendering();
        buffer = [0, 1].map((ch) => rendered.getChannelData(ch).subarray(history2));
        signal.throwIfAborted();
      }
      const ceiling = (x) => Math.abs(x) < 0.9 ? x : Math.sign(x) * (0.9 + 0.095 * Math.tanh((Math.abs(x) - 0.9) / 0.095));
      return async (first, left, right) => {
        const limit = first + left.length;
        while (index < cues.length) {
          const cue = cues[index], from = cue.first * perTick, to = cue.last * perTick;
          if (from >= limit) return;
          if (first >= to) {
            index++;
            buffer = null;
            continue;
          }
          const sample = Math.max(first, from);
          if (!buffer || sample >= end) await render(cue, sample);
          const stop = Math.min(end, limit);
          for (let pos = sample; pos < stop; pos++) {
            const i = pos - first, k = pos - start;
            const level = Math.min(1, (pos - from) / fade, (to - 1 - pos) / fade);
            left[i] = ceiling(left[i] + buffer[0][k] * level);
            right[i] = ceiling(right[i] + buffer[1][k] * level);
          }
          first = stop;
          if (stop >= to) {
            index++;
            buffer = null;
          }
          if (stop === limit) return;
        }
      };
    }
    function makeMovieMux(width, height, fps, sampleRate = 48e3) {
      const rates = [96e3, 88200, 64e3, 48e3, 44100, 32e3, 24e3, 22050, 16e3, 12e3, 11025, 8e3, 7350];
      const rateIndex = rates.indexOf(sampleRate);
      const check = (ok, message) => {
        if (!ok) throw new Error("MP4: " + message);
      };
      check([width, height].every((x) => Number.isInteger(x) && x > 0 && x <= 65535), "invalid dimensions");
      check(rateIndex >= 0 && sampleRate < 65536, "unsupported AAC sample rate");
      check(Number.isInteger(fps) && fps > 0 && 9e4 % fps === 0 && sampleRate % fps === 0, "unsupported frame rate");
      const zeros = (n) => new Uint8Array(n), bytes = (...v2) => Uint8Array.of(...v2);
      const u16 = (n) => bytes(n >>> 8, n), u24 = (n) => bytes(n >>> 16, n >>> 8, n);
      const u32 = (n) => bytes(n >>> 24, n >>> 16, n >>> 8, n);
      const u64 = (n) => bytes(...u32(Math.floor(n / 4294967296)), ...u32(n));
      const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
      function join(...parts) {
        const data = zeros(parts.reduce((size, p) => size + p.length, 0));
        let i = 0;
        for (const p of parts) {
          data.set(p, i);
          i += p.length;
        }
        return data;
      }
      const box = (tag, ...p) => join(u32(p.reduce((size, b) => size + b.length, 8)), ascii(tag), ...p);
      const full = (tag, flags, ...p) => box(tag, u32(flags), ...p);
      const matrix = join(u32(65536), zeros(12), u32(65536), zeros(12), u32(1073741824));
      const ftyp = box("ftyp", ascii("isom"), u32(512), ascii("isomiso2avc1mp41mp42"));
      const track = () => ({ sizes: [], offsets: [], keys: [], first: null, last: null, config: null, bytes: 0, maxSize: 0 });
      const v = track(), a = track();
      const pages = [];
      let page = null, used = 0, total = 0, done = false;
      function seal() {
        if (used) pages.push(new Blob([page.subarray(0, used)]));
        used = 0;
      }
      function append(t, c, meta) {
        check(!done, "already finished");
        const n = c.byteLength, ts = c.timestamp;
        check(n > 0 && Number.isSafeInteger(ts), "empty or invalid chunk");
        if (t === v) {
          check(t.last === null || ts > t.last, "AVC requires presentation order (no B frames)");
          check(t.last !== null || c.type === "key", "first frame must be a keyframe");
        }
        const config = meta?.decoderConfig, desc = config?.description;
        if (desc?.byteLength) {
          const b = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc);
          if (!t.config) t.config = b.slice();
          else check(b.length === t.config.length && b.every((x, i) => x === t.config[i]), "decoder configuration changed");
        }
        if (t === v && config?.colorSpace) t.color = config.colorSpace;
        if (used + n > (page?.length || 0)) seal();
        if (!page || n > page.length) page = zeros(Math.max(4 * 1024 * 1024, n));
        c.copyTo(page.subarray(used, used + n));
        if (t.first === null) t.first = ts;
        t.last = ts;
        if (t === v && c.type === "key") t.keys.push(t.sizes.length + 1);
        t.offsets.push(total);
        t.sizes.push(n);
        t.bytes += n;
        t.maxSize = Math.max(t.maxSize, n);
        used += n;
        total += n;
      }
      function video(chunk, metadata) {
        append(v, chunk, metadata);
      }
      function audio(chunk, metadata) {
        append(a, chunk, metadata);
      }
      function avc1() {
        check(v.config?.length >= 7 && v.config[0] === 1, "missing avcC, request AVC format avc");
        const cs = v.color;
        const prim = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 }[cs?.primaries];
        const tr2 = { bt709: 1, smpte170m: 6, "iec61966-2-1": 13, "bt2020-10": 14, pq: 16, hlg: 18 }[cs?.transfer];
        const mat = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, "bt2020-ncl": 9 }[cs?.matrix];
        const colr = cs && [prim, tr2, mat].some((x) => x != null) ? box("colr", ascii("nclx"), u16(prim ?? 2), u16(tr2 ?? 2), u16(mat ?? 2), bytes(cs.fullRange ? 128 : 0)) : zeros(0);
        return box(
          "avc1",
          zeros(6),
          u16(1),
          zeros(16),
          u16(width),
          u16(height),
          u32(72 * 65536),
          u32(72 * 65536),
          zeros(4),
          u16(1),
          zeros(32),
          u16(24),
          u16(65535),
          box("avcC", v.config),
          colr
        );
      }
      function descriptor(tag, ...parts) {
        const b = join(...parts), len = [b.length & 127];
        for (let n = b.length >>> 7; n; n >>>= 7) len.unshift(128 | n & 127);
        return join(bytes(tag, ...len), b);
      }
      function mp4a() {
        const asc = a.config || u16(2 << 11 | rateIndex << 7 | 2 << 3);
        check(asc.length >= 2 && asc[0] >>> 3 === 2 && (asc[0] & 7) * 2 + (asc[1] >>> 7) === rateIndex && (asc[1] >>> 3 & 15) === 2 && !(asc[1] & 4), "expected AAC-LC stereo, 1024 samples per packet");
        const avg = Math.round(8 * a.bytes * sampleRate / (1024 * a.sizes.length));
        const maxRate = Math.ceil(8 * a.maxSize * sampleRate / 1024);
        const decoder = descriptor(4, bytes(64, 21), u24(a.maxSize), u32(maxRate), u32(avg), descriptor(5, asc));
        const es = descriptor(3, u16(2), bytes(0), decoder, descriptor(6, bytes(2)));
        return box(
          "mp4a",
          zeros(6),
          u16(1),
          zeros(8),
          u16(2),
          u16(16),
          zeros(4),
          u32(sampleRate * 65536),
          full("esds", 0, es)
        );
      }
      function table(values, base = 0, wide = false) {
        const stride = wide ? 8 : 4, data = zeros(values.length * stride), view = new DataView(data.buffer);
        for (let i = 0; i < values.length; i++) {
          const n = base + values[i], off = i * stride;
          if (wide) view.setUint32(off, Math.floor(n / 4294967296));
          view.setUint32(off + stride - 4, n);
        }
        return data;
      }
      function trak(t, base, movieDuration) {
        const video2 = t === v, n = t.sizes.length, scale = video2 ? 9e4 : sampleRate, delta = video2 ? 9e4 / fps : 1024;
        const length = n * delta;
        check(length <= 4294967295, "track too long for version 0 mdhd");
        const skip = video2 ? 0 : Math.max(0, Math.round((v.first - a.first) * sampleRate / 1e6));
        const duration = video2 ? movieDuration : Math.min(movieDuration, length - skip);
        check(duration > 0, "empty audio after priming");
        const edts = video2 || !skip && duration === length ? zeros(0) : box("edts", full("elst", 0, u32(1), u32(duration), u32(skip), u16(1), u16(0)));
        const tkhd = full(
          "tkhd",
          7,
          zeros(8),
          u32(video2 ? 1 : 2),
          zeros(4),
          u32(duration),
          zeros(12),
          u16(video2 ? 0 : 256),
          zeros(2),
          matrix,
          u32(video2 ? width * 65536 : 0),
          u32(video2 ? height * 65536 : 0)
        );
        const mdhd = full("mdhd", 0, zeros(8), u32(scale), u32(length), u16(21956), zeros(2));
        const hdlr = full(
          "hdlr",
          0,
          zeros(4),
          ascii(video2 ? "vide" : "soun"),
          zeros(12),
          ascii(video2 ? "VideoHandler" : "SoundHandler"),
          bytes(0)
        );
        const dinf = box("dinf", full("dref", 0, u32(1), full("url ", 1)));
        const wide = base + t.offsets[n - 1] > 4294967295;
        const stbl = box(
          "stbl",
          full("stsd", 0, u32(1), video2 ? avc1() : mp4a()),
          full("stts", 0, u32(1), u32(n), u32(delta)),
          video2 ? full("stss", 0, u32(t.keys.length), table(t.keys)) : zeros(0),
          full("stsc", 0, u32(1), u32(1), u32(1), u32(1)),
          full("stsz", 0, u32(0), u32(n), table(t.sizes)),
          full(wide ? "co64" : "stco", 0, u32(n), table(t.offsets, base, wide))
        );
        const minf = box("minf", video2 ? full("vmhd", 1, zeros(8)) : full("smhd", 0, zeros(4)), dinf, stbl);
        return box("trak", tkhd, edts, box("mdia", mdhd, hdlr, minf));
      }
      function finish(priming = 0) {
        if (a.first === v.first && a.sizes.length * 1024 - v.sizes.length * (sampleRate / fps) >= priming)
          a.first -= Math.round(priming * 1e6 / sampleRate);
        check(!done, "already finished");
        check(v.sizes.length > 0, "no video");
        const duration = v.sizes.length * (sampleRate / fps);
        const mdat = total + 8 > 4294967295 ? join(u32(1), ascii("mdat"), u64(total + 16)) : join(u32(total + 8), ascii("mdat"));
        const base = ftyp.length + mdat.length;
        const mvhd = full(
          "mvhd",
          0,
          zeros(8),
          u32(sampleRate),
          u32(duration),
          u32(65536),
          u16(256),
          zeros(10),
          matrix,
          zeros(24),
          u32(a.sizes.length ? 3 : 2)
        );
        const moov = box("moov", mvhd, trak(v, base, duration), a.sizes.length ? trak(a, base, duration) : zeros(0));
        seal();
        page = null;
        done = true;
        const result = new Blob([ftyp, mdat, ...pages, moov], { type: "video/mp4" });
        pages.length = 0;
        for (const t of [v, a]) t.sizes.length = t.offsets.length = t.keys.length = 0;
        return result;
      }
      return { video, audio, finish };
    }
    const rideVideo = {
      codec: "avc1.64002a",
      width: 1920,
      height: 1080,
      bitrate: 34e6,
      framerate: 30,
      latencyMode: "realtime",
      avc: { format: "avc" }
    };
    const rideAudio = { codec: "mp4a.40.2", sampleRate: 48e3, numberOfChannels: 2, bitrate: 192e3, aac: { format: "aac" } };
    const rideTickRate = 120, rideSoundRate = 60;
    const rideTicksPerFrame = rideTickRate / rideVideo.framerate, rideTicksPerBlock = rideTickRate / rideSoundRate;
    async function canExportRide() {
      if (!window.VideoEncoder || !window.AudioEncoder || !window.VideoFrame || !window.AudioData) return false;
      try {
        const [video, audio] = await Promise.all([VideoEncoder.isConfigSupported(rideVideo), AudioEncoder.isConfigSupported(rideAudio)]);
        return video.supported && audio.supported;
      } catch {
        return false;
      }
    }
    async function encodeRide(canvas, frames, next, progress, signal, ticks, cues = []) {
      const { width, height, framerate: fps } = rideVideo, { sampleRate, numberOfChannels } = rideAudio;
      const music = movieStereo(cues, sampleRate, signal);
      const mux = makeMovieMux(width, height, fps, sampleRate);
      const yieldTask = () => new Promise((resolve) => setTimeout(resolve, 0));
      let fault = null, video, audio, videoPackets = 0, audioPackets = 0;
      const error2 = (e) => {
        fault = e;
      };
      function check() {
        signal.throwIfAborted();
        if (fault) throw fault;
      }
      const blocksPerFrame = rideSoundRate / fps, block = sampleRate / rideSoundRate;
      const activeSamples = ticks * (sampleRate / rideTickRate);
      const sound = makeStraightSix(sampleRate), pcm = new Float32Array(block * numberOfChannels);
      sound.impactFx = createImpactLayer(sampleRate, getImpactPCM());
      sound.wiperFx = createWiperLayer(sampleRate, getWiperPCM());
      const left = pcm.subarray(0, block), right = pcm.subarray(block);
      const time = (i) => Math.round(i * 1e6 / fps);
      try {
        video = new VideoEncoder({ error: error2, output: (c, m) => {
          try {
            mux.video(c, m);
            videoPackets++;
          } catch (e) {
            error2(e);
          }
        } });
        audio = new AudioEncoder({ error: error2, output: (c, m) => {
          try {
            mux.audio(c, m);
            audioPackets++;
          } catch (e) {
            error2(e);
          }
        } });
        video.configure(rideVideo);
        audio.configure(rideAudio);
        for (let i = 0; i < frames; i++) {
          if (i % 3 === 0) await yieldTask();
          check();
          while (video.encodeQueueSize >= 4 || audio.encodeQueueSize + blocksPerFrame > 12) {
            await yieldTask();
            check();
          }
          const states = next(i);
          const timestamp = time(i);
          const frame = new VideoFrame(canvas, { timestamp, duration: time(i + 1) - timestamp, alpha: "discard" });
          try {
            video.encode(frame, { keyFrame: i % (2 * fps) === 0 });
          } finally {
            frame.close();
          }
          for (let b = 0; b < blocksPerFrame; b++) {
            const first = (i * blocksPerFrame + b) * block;
            if (first >= activeSamples) pcm.fill(0);
            else {
              const state = states[b];
              if (state.wave && !sound.waveFx) sound.waveFx = createWaveLayer(sampleRate, getWavePCM());
              sound(left, right, state);
              const volume = state.mix.volume * 0.01;
              for (let j = 0; j < block; j++) {
                const pos = first + j;
                const gain = volume * Math.max(0, Math.min(1, pos / 384, (activeSamples - 1 - pos) / 384));
                left[j] *= gain;
                right[j] *= gain;
              }
            }
            if (music) await music(first, left, right);
            const data = new AudioData({
              format: "f32-planar",
              sampleRate,
              numberOfChannels,
              numberOfFrames: block,
              timestamp: Math.round(first * 1e6 / sampleRate),
              data: pcm
            });
            try {
              audio.encode(data);
            } finally {
              data.close();
            }
          }
          if (i % 3 === 0 || i === frames - 1) progress(i + 1, frames);
        }
        await Promise.all([video.flush(), audio.flush()]);
        check();
        if (videoPackets !== frames || !audioPackets) throw Error("Incomplete output");
        const priming = /Mac/.test(navigator.platform) && /Chrome\//.test(navigator.userAgent) ? 2112 : 0;
        return mux.finish(priming);
      } finally {
        for (const encoder of [video, audio]) if (encoder && encoder.state !== "closed") encoder.close();
      }
    }
    function rideRecorder({ get, click, mode, home, pause, flash, display, settings, checkpoint, replay }) {
      const panel = get("moviePanel"), record = get("movie"), inMenu = get("moviePause");
      const title = get("movieTitle"), detail2 = get("movieDetail"), track = get("movieTrack"), bar = get("movieBar");
      const link = get("movieDownload"), again = get("movieAgain"), last = get("movieLast"), close = get("movieClose");
      const support = canExportRide();
      let writing = false, tape = null, config = null, job = null, wipe = false, url = null, second = -1, ready = null;
      const clock = () => display(tape.ticks.length / rideTickRate).split(".")[0];
      function labels() {
        const waiting = writing && !tape.ticks.length;
        const state = mode() === "pause" ? home() : mode();
        const allowed = state === "ready" || state === "run";
        record.hidden = mode() === "ready" || !allowed;
        inMenu.hidden = !allowed;
        get("movieRetry").hidden = writing || !tape?.ticks.length;
        const label = tr(!writing ? "\u0417\u0430\u043F\u0438\u0441\u0430\u0442\u044C \u0437\u0430\u0435\u0437\u0434" : waiting ? "\u041E\u0442\u043C\u0435\u043D\u0438\u0442\u044C \u0437\u0430\u043F\u0438\u0441\u044C" : "\u0417\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044C \u0437\u0430\u043F\u0438\u0441\u044C");
        record.setAttribute("aria-pressed", String(writing));
        record.setAttribute("aria-label", label);
        record.title = label + " \xB7 V";
        get("movieText").textContent = !writing ? label : waiting ? tr("\u0416\u0434\u0443 \u0441\u0442\u0430\u0440\u0442\u0430") : tr("\u0421\u0442\u043E\u043F") + " \xB7 " + clock();
        get("moviePauseText").textContent = label;
        inMenu.setAttribute("aria-pressed", String(writing));
      }
      function step(input) {
        if (!writing) return;
        if (!tape.ticks.length) tape.start = checkpoint();
        if (!config) config = settings();
        tape.ticks.push({ radio: tape.radio.tick(tape.ticks.length), input, config, wipe, yaw: userYaw, pitch: lookUp, roll: userRoll });
        wipe = false;
        const sec = Math.floor(tape.ticks.length / rideTickRate);
        if (second !== sec) {
          second = sec;
          labels();
        }
      }
      function show() {
        if (!panel.open) panel.showModal();
        track.hidden = again.hidden = link.hidden = true;
        close.disabled = false;
        close.textContent = tr("\u0417\u0430\u043A\u0440\u044B\u0442\u044C");
        close.focus({ preventScroll: true });
      }
      function unsupported() {
        show();
        title.textContent = tr("\u042D\u043A\u0441\u043F\u043E\u0440\u0442 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D");
        detail2.textContent = tr("\u041E\u0442\u043A\u0440\u043E\u0439 \u044D\u0442\u043E\u0442 \u0444\u0430\u0439\u043B \u0432 Chrome \u043D\u0430 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0435 \u0441 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u043A\u043E\u0439 \u043A\u043E\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F H.264 \u0438 AAC.");
      }
      support.then((ok) => {
        ready = ok;
      });
      function toggle() {
        if (panel.open) return;
        if (writing) {
          stop();
          return;
        }
        const state = mode() === "pause" ? home() : mode();
        if (state !== "ready" && state !== "run") return;
        if (ready === false) {
          if (mode() === "run") pause();
          unsupported();
          return;
        }
        tape = { ticks: [], start: null, radio: radioTimeline() };
        config = null;
        second = -1;
        writing = true;
        wipe = false;
        labels();
        flash(tr(state === "ready" ? "\u0417\u0430\u043F\u0438\u0441\u044C \u043D\u0430\u0447\u043D\u0451\u0442\u0441\u044F \u0441\u043E \u0441\u0442\u0430\u0440\u0442\u043E\u043C \xB7 V \u0434\u043B\u044F \u043E\u0442\u043C\u0435\u043D\u044B" : "\u0417\u0430\u043F\u0438\u0441\u044C \xB7 V \u0434\u043B\u044F \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043D\u0438\u044F"));
      }
      function stop() {
        if (!writing) return;
        writing = false;
        labels();
        if (!tape.ticks.length) {
          tape = null;
          flash(tr("\u0417\u0430\u043F\u0438\u0441\u044C \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430"));
          return;
        }
        if (mode() === "run") pause();
        exportMovie();
      }
      function dismiss() {
        if (job) {
          job.abort();
          close.disabled = true;
          close.textContent = tr("\u041E\u0442\u043C\u0435\u043D\u044F\u0435\u043C\u2026");
          return;
        }
        panel.close();
        document.activeElement?.blur();
      }
      function finished() {
        show();
        title.textContent = tr("\u0417\u0430\u0435\u0437\u0434 \u0433\u043E\u0442\u043E\u0432");
        detail2.textContent = tr("{0} \xB7 {1} \u041C\u0411 \xB7 \u0421\u0442\u0435\u0440\u0435\u043E \xB7 \u0411\u0435\u0437 \u0438\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441\u0430", localNumber(link.dataset.duration), localNumber(link.dataset.megabytes));
        link.hidden = false;
        link.focus({ preventScroll: true });
      }
      async function exportMovie() {
        if (job || !tape?.ticks.length) return;
        show();
        title.textContent = tr("\u041F\u043E\u0434\u0433\u043E\u0442\u043E\u0432\u043A\u0430 \u0432\u0438\u0434\u0435\u043E");
        detail2.textContent = tr("\u0417\u0430\u0435\u0437\u0434 {0} \xB7 \u0411\u0435\u0437 \u0438\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441\u0430 \u0438 \u043F\u0430\u0443\u0437", clock());
        close.textContent = tr("\u041E\u0442\u043C\u0435\u043D\u0438\u0442\u044C");
        track.hidden = false;
        bar.style.width = "0%";
        track.setAttribute("aria-valuenow", "0");
        const frames = Math.ceil(tape.ticks.length / rideTicksPerFrame);
        const duration = display(frames / rideVideo.framerate);
        const controller = job = new AbortController();
        try {
          if (!await support) {
            unsupported();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 35));
          controller.signal.throwIfAborted();
          const blob = await replay(tape, frames, (n, total) => {
            const percent = Math.floor(n * 100 / total);
            title.textContent = percent === 100 ? tr("\u0421\u0431\u043E\u0440\u043A\u0430 MP4") : tr("\u042D\u043A\u0441\u043F\u043E\u0440\u0442 \xB7 {0}%", percent);
            bar.style.width = percent + "%";
            track.setAttribute("aria-valuenow", percent);
            detail2.textContent = tr("{0} \u0438\u0437 {1} \xB7 \u041E\u0441\u0442\u0430\u0432\u044C \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u043E\u0442\u043A\u0440\u044B\u0442\u043E\u0439", display(n / rideVideo.framerate).split(".")[0], duration.split(".")[0]);
          }, controller.signal);
          controller.signal.throwIfAborted();
          const source = URL.createObjectURL(blob);
          if (url) URL.revokeObjectURL(url);
          link.href = url = source;
          link.download = "Minus-34-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 19).replace(/[T:]/g, "-") + ".mp4";
          link.dataset.duration = duration;
          link.dataset.megabytes = (blob.size / 1e6).toFixed(1);
          last.hidden = false;
          tape = config = null;
          finished();
        } catch (e) {
          show();
          again.hidden = false;
          title.textContent = controller.signal.aborted ? tr("\u042D\u043A\u0441\u043F\u043E\u0440\u0442 \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D") : tr("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0431\u0440\u0430\u0442\u044C \u0432\u0438\u0434\u0435\u043E");
          detail2.textContent = tr("\u0417\u0430\u0435\u0437\u0434 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u0434\u043E \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0439 \u0437\u0430\u043F\u0438\u0441\u0438 \u0438\u043B\u0438 \u0437\u0430\u043A\u0440\u044B\u0442\u0438\u044F \u0432\u043A\u043B\u0430\u0434\u043A\u0438. \u041C\u043E\u0436\u043D\u043E \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u044C \u044D\u043A\u0441\u043F\u043E\u0440\u0442.");
          if (!controller.signal.aborted) console.error("Export", e);
        } finally {
          job = null;
          close.disabled = false;
          close.textContent = tr("\u0417\u0430\u043A\u0440\u044B\u0442\u044C");
          get("movieRetry").hidden = !tape?.ticks.length;
        }
      }
      click("movie", toggle);
      click("moviePause", toggle);
      click("movieClose", dismiss);
      click("movieAgain", exportMovie);
      click("movieRetry", exportMovie);
      click("movieLast", finished);
      panel.addEventListener("cancel", (e) => {
        e.preventDefault();
        dismiss();
      });
      return {
        step,
        toggle,
        stop,
        dismiss,
        dispose() {
          if (url) URL.revokeObjectURL(url);
        },
        get blocked() {
          return panel.open;
        },
        get active() {
          return writing && tape.ticks.length > 0;
        },
        wiped() {
          if (writing && tape.ticks.length) wipe = true;
        },
        changed() {
          config = null;
        },
        modeChanged() {
          if (writing) tape.radio.cut();
          config = null;
          labels();
          if (writing && (mode() === "done" || mode() === "crash")) queueMicrotask(stop);
        }
      };
    }
    function createMenuGlass(T2, renderer2, canvas) {
      const camera = new T2.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const half = () => trackRT(new T2.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false, type: rtType }));
      const near = half(), far = half();
      const U = {
        shot: { value: null },
        small: { value: near.texture },
        blurred: { value: far.texture },
        inside: { value: cockpit.texture },
        shape: u.actionLens,
        lightMeter: u.lightMeter,
        glows: u.glows,
        sensorCrop: u.sensorCrop,
        ...!phoneLayout ? { wetSource: u.wetSource, wetSpectrum: u.wetSpectrum } : {},
        film: u.film,
        eyePos: u.eyePos,
        localBeam: u.localBeam,
        pixel: { value: new T2.Vector2() },
        amount: { value: 1 }
      };
      const plane = new T2.PlaneGeometry(2, 2);
      function pass(fragmentShader) {
        const scene = new T2.Scene();
        const material = new T2.ShaderMaterial({
          depthWrite: false,
          depthTest: false,
          uniforms: U,
          vertexShader: "varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}",
          fragmentShader: "varying vec2 v;uniform sampler2D shot,small,blurred;uniform vec2 pixel;uniform float amount;\n" + fragmentShader
        });
        const quad = new T2.Mesh(plane, material);
        quad.frustumCulled = false;
        scene.add(quad);
        return scene;
      }
      const down = pass(`
 vec3 light(vec2 o){
   vec3 c=texture2D(shot,v+o*pixel).rgb;
   float peak=max(c.r,max(c.g,c.b));
   return c*c*(1.+8.*smoothstep(.72,1.,peak)*smoothstep(.85,1.,peak));
 }
 void main(){
   gl_FragColor=vec4((light(vec2(-1,-1))+light(vec2(1,-1))+light(vec2(-1,1))+light(vec2(1,1)))*.25,1.);
 }`);
      const lens = pass(`
 uniform vec2 sensorCrop;
 void main(){
   vec3 c=texture2D(small,v).rgb;
   vec2 axis=vec2(1.,0.);
   for(int j=0;j<45;j++){
     float r=sqrt((float(j)+.5)/45.);
     c+=texture2D(small,v+axis*r*amount*vec2(.0082,.01458)/sensorCrop).rgb;
     axis=mat2(-.73737,.67549,-.67549,-.73737)*axis;
   }
   c=sqrt(c/46.);
   gl_FragColor=vec4(c/(1.+max(c-.7,0.)*.78),1.);
 }`);
      const optics2 = `
 uniform vec4 glows[6];
 uniform sampler2D lightMeter;
 uniform float shape;
 uniform vec2 sensorCrop;
 vec2 sensor(vec2 v){
   vec2 d=v-.5,plane=d*sensorCrop,p=plane*vec2(1.777778,1.);
   float theta=max(.0001,1.06*length(p)/1.01986);
   float f=.998*(1.06/tan(1.06))*tan(theta)/theta;
   return .5+d*mix(1.+.04*(dot(plane,plane)-.5),f,shape);
 }`;
      const screen = pass(optics2 + `
 ${paneLightGLSL}
 uniform sampler2D inside,film;
 uniform mat4 localBeam;
 uniform vec3 eyePos;
 void main(){
   vec3 b=texture2D(blurred,v).rgb;
   vec2 p=sensor(v);
   for(int i=0;i<6;i++){
     if(glows[i].w<=0.)continue;
     vec2 d=(p-glows[i].xy)*vec2(1.777778,1.)*sensorCrop;
     float x=length(d)/(.019*max(.1,amount));
     if(x<1.6){
       vec3 l=texelFetch(lightMeter,ivec2(i,0),0).rgb;
       float aperture=1.-smoothstep(.78,1.13,x);
       vec3 power=l/(.35+max(l.r,max(l.g,l.b)));
       b+=power*(.23*aperture+.09*exp(-48.*(x-.89)*(x-.89)))*(1.-b);
     }
   }
   // Refocus on the *live* film on the physical pane. One solver supplies
   // every impact, melting flake, bead and rising trail to both lenses.
   vec3 base=texture2D(shot,v).rgb;
   float interior=texture2D(inside,p).a;
   vec3 graded=b*vec3(.98,1.,1.05)+vec3(.003,.007,.012);
   float weight=.84-.44*interior;
   vec3 color=mix(base,graded,smoothstep(.0,.86,amount)*weight);
   if(interior<.995){
     vec3 dir=normalize((localBeam*vec4(p*2.-1.,1.,1.)).xyz);
     const float C=${cos(paneTilt)},S=${sin(paneTilt)};
     float reach=(${paneZ}+S*(eyePos.y-.943)-C*(eyePos.z+1.077))/min(-.05,C*dir.z-S*dir.y);
     vec3 wp=eyePos+dir*reach;
     vec2 surface=vec2(wp.x,C*(wp.y-.943)+S*(wp.z+1.077));
     vec2 local=(surface+vec2(.5,.041))/vec2(1.656,.621);
     if(surface.x>-.474&&surface.x<1.135&&surface.y>-.018&&surface.y<.545){
       vec4 bead=texture2D(film,local);
       vec2 eps=1./vec2(2304.,864.);
       vec2 n=vec2(texture2D(film,local+vec2(eps.x,0.)).r-texture2D(film,local-vec2(eps.x,0.)).r,
                   texture2D(film,local+vec2(0.,eps.y)).r-texture2D(film,local-vec2(0.,eps.y)).r);
       float coverage=clamp(bead.g+bead.b+.44*bead.a+1.3*length(n),0.,1.);
       if(coverage>.001){
         vec2 ray=clamp(v*.63+vec2(.185,.16)+n*vec2(.72,1.14)/sensorCrop,vec2(.002),vec2(.998));
         vec3 bent=sqrt(texture2D(small,ray).rgb);
         vec3 tint=mix(vec3(.64,.74,.87),b+.45,.62);
         float edge=clamp(length(n)*2.1,0.,1.);
         vec3 beadColor=mix(base,bent,.45)*(1.-.58*edge);
         beadColor+=tint*(.13*bead.b+.075*bead.a+.59*max(-n.y,0.)+.09*edge);
${phoneLayout ? `         for(int i=0;i<6;i++){
           if(glows[i].w<=0.)continue;
           vec2 d=(p-glows[i].xy)*vec2(1.77778,1.)*sensorCrop;
           if(dot(d,d)>.7)continue;
           vec3 l=texelFetch(lightMeter,ivec2(i,0),0).rgb;
           vec3 src=l/(.19+max(l.r,max(l.g,l.b)));
           vec2 k=n*2.7-d*1.35;
           float hit=dot(k,k);
           float arc=clamp(dot(normalize(n+vec2(0.,-.001)),normalize(d+vec2(.006,-.03))),0.,1.);
           beadColor+=src*(1.55*exp(-hit/.028)+.53*edge*pow(arc,9.))/(1.+3.*dot(d,d));
         }
` : `         vec3 glint=wetLight(wp,dir,-n,vec3(0.),bead,0.,0.);
         beadColor+=1.1*glint/(.57+glint);
`}         color=mix(color,beadColor,coverage*(1.-interior)*amount);
       }
     }
   }
   gl_FragColor=vec4(color,1.);
 }`);
      return function menuGlass(seconds, focus = 1) {
        if (!(focus > 0)) return;
        const W = canvas.width, H = canvas.height;
        if (!U.shot.value || W !== U.shot.value.image.width || H !== U.shot.value.image.height) {
          U.shot.value?.dispose();
          U.shot.value = new T2.FramebufferTexture(W, H);
          U.shot.value.magFilter = U.shot.value.minFilter = T2.LinearFilter;
          U.pixel.value.set(1 / W, 1 / H);
          near.setSize(Math.ceil(W / 4), Math.ceil(H / 4));
          far.setSize(Math.ceil(W / 4), Math.ceil(H / 4));
        }
        U.amount.value = Math.min(1, focus);
        renderer2.copyFramebufferToTexture(U.shot.value);
        try {
          renderer2.setRenderTarget(near);
          renderer2.render(down, camera);
          renderer2.setRenderTarget(far);
          renderer2.render(lens, camera);
          renderer2.setRenderTarget(null);
          renderer2.render(screen, camera);
        } finally {
          if (renderer2.getRenderTarget()) renderer2.setRenderTarget(null);
        }
      };
    }
    {
      let resetFrames = function() {
        frameStats = { previous: null, ms: 0, n: 0, count: 0, first: 0, last: 0, worst: Infinity, where: 0, slow: 0, width: 0 };
        get("frameReport").hidden = true;
      }, trackFrames = function(now) {
        const f = frameStats, prior = f.previous;
        f.previous = now;
        if (prior === null || now <= prior) return;
        const dt = now - prior;
        if (dt > 50.5) f.slow++;
        f.n++;
        f.ms += dt;
        if (f.ms < 1e3) return;
        const hz = f.n * 1e3 / f.ms;
        f.last = hz;
        if (f.count < 3) f.first += hz;
        if (hz < f.worst) {
          f.worst = hz;
          f.where = Math.round(Math.max(0, car.distance));
          f.width = canvas.width;
          f.height = canvas.height;
        }
        f.count++;
        f.ms = f.n = 0;
      }, showFrames = function() {
        const f = frameStats, box = get("frameReport");
        box.hidden = !f.count;
        if (!f.count) return;
        get("frameValues").textContent = tr("FPS \xB7 \u0441\u0442\u0430\u0440\u0442 {0}   /   \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u044F\u044F \u0441\u0435\u043A\u0443\u043D\u0434\u0430 {1}", Math.round(f.first / Math.min(f.count, 3)), Math.round(f.last));
        get("frameLow").textContent = tr("\u041C\u0438\u043D\u0438\u043C\u0443\u043C \u0437\u0430 \u0441\u0435\u043A\u0443\u043D\u0434\u0443 \xB7 {0} FPS \u043D\u0430 {1} \xB7 {2} \xB7 \u043A\u0430\u0434\u0440\u043E\u0432 \u0434\u043E\u043B\u044C\u0448\u0435 50 \u043C\u0441 \u2014 {3}", Math.round(f.worst), unitText(f.where, "\u043C"), f.width === 1216 ? f.height + "p" : f.width === 1280 ? "720p" : "Full HD", f.slow);
      }, streamAround = function(s) {
        if (!endless) return;
        updRoad.ensure(s);
        updForest.ensure(s);
        ensureFixtures(s);
        poleImpacts.ensure(s);
        roadside.ensure(s);
        if (ensureChevrons) ensureChevrons(s);
        streamSnowProfile(s);
      }, formatDistance = function(m) {
        const metres = Math.floor(max(0, m));
        return metres < 1e3 ? unitText(metres, "\u043C") : unitText((metres / 1e3).toFixed(3), "\u043A\u043C");
      }, saveDistance = function(force = false) {
        if (!endless || practice || !car || !highWater) return;
        const metres = Math.floor(highWater);
        rankedRun?.progress(metres, car.t, force);
        if (metres <= (best || 0) || !force && metres - lastSaved < 100) return;
        lastSaved = metres;
        best = driverBook.improve(recordKey(), metres, true);
      }, goCourse = function(hash) {
        if (movie.active) {
          flash(tr("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0437\u0430\u0432\u0435\u0440\u0448\u0438 \u0437\u0430\u043F\u0438\u0441\u044C \u043A\u043B\u0430\u0432\u0438\u0448\u0435\u0439 V"));
          return;
        }
        if (location.hash === hash) return;
        try {
          history.replaceState(null, "", hash);
        } catch {
          location.hash = hash;
        }
        location.reload();
      }, interpolate = function(o, a, b, f) {
        for (const k of motionKeys) o[k] = mix(a[k], b[k], f);
        o.recoverableHit = b.recoverableHit;
        o.lensKmh = mix(a.lensKmh, b.lensKmh, f);
        o.gear = b.gear;
        o.fromGear = b.fromGear;
        o.nextGear = b.nextGear;
        o.shift = a.shift >= 0 && b.shift >= 0 ? mix(a.shift, b.shift, f) : b.shift;
      }, display = function(t) {
        const c = Math.floor(t * 100 + 1e-5);
        return Math.floor(c / 6e3) + ":" + String(Math.floor(c / 100) % 60).padStart(2, "0") + "." + String(c % 100).padStart(2, "0");
      }, personal = function() {
        best = driverBook.best(recordKey());
        previousBest = lastSaved = best || 0;
        get("miniBest").textContent = get("bestIntro").textContent = endless ? best ? tr("\u0420\u0435\u043A\u043E\u0440\u0434 {0}", formatDistance(best)) : tr("\u041D\u0430 \u0434\u0438\u0441\u0442\u0430\u043D\u0446\u0438\u044E") : best ? tr("\u041B\u0443\u0447\u0448\u0435\u0435 {0}", display(best)) : tr("\u041D\u0430 \u0432\u0440\u0435\u043C\u044F");
      }, buildMap = function() {
        const mapMetres = endless ? 1500 : routeLength;
        const pts = [];
        for (let m = 0; m <= mapMetres; m += 4) pts.push(roadX(roadStation(m)));
        if (mapMetres % 4) pts.push(roadX(finishStation));
        const lo = Math.min(...pts), scale = 42 / Math.max(1, Math.max(...pts) - lo);
        const y = (x) => (16 + (x - lo) * scale).toFixed(2);
        const path = pts.map((x, i) => (i ? "L" : "M") + (8 + 300 * Math.min(mapMetres, i * 4) / mapMetres).toFixed(2) + " " + y(x)).join("");
        get("mapView").innerHTML = '<path stroke="#e1e4e6" stroke-width="2" d="' + path + '"/><circle cx="8" cy="' + y(pts[0]) + '" r="4.3" stroke="none" fill="#ffb574"/><path stroke="#ffb574" transform="translate(308 ' + y(pts.at(-1)) + ')" d="M0 0V-13M1 -12h8l-2 2.5 2 2.5H1Z"/>';
        if (endless) {
          const svg = get("mapView");
          svg.lastElementChild.remove();
          const trail = document.createElementNS("http://www.w3.org/2000/svg", "path");
          trail.setAttribute("d", "M308 " + y(pts.at(-1)) + "h13");
          trail.setAttribute("stroke", "#ffb574");
          trail.setAttribute("stroke-dasharray", "2 3");
          svg.appendChild(trail);
          return;
        }
        for (const item of bendNotes) {
          const tick = document.createElement("b");
          tick.style.left = 100 * item[0] / routeLength + "%";
          get("line").appendChild(tick);
        }
      }, flash = function(s) {
        if (mode === "run" && musicHint) musicHint.hidden = true;
        clearTimeout(toastTimer);
        get("toast").textContent = s;
        get("toast").hidden = false;
        toastTimer = setTimeout(() => get("toast").hidden = true, 1650);
      }, setMode = function(m) {
        nextRear = null;
        if (mode === "mirrors" && m !== "mirrors") {
          inspectMirror = 0;
          lens();
        }
        if (mode === "seat" && m !== "seat") previewKmh = null;
        if (mode === "audio" && m !== "audio") audioDrive.stop();
        get("audioPanel").hidden = m !== "audio";
        if (m !== "run") enteringRace = false;
        mode = m;
        movie.modeChanged();
        dirty = true;
        clockLast = performance.now();
        carry = 0;
        if (mode === "run") {
          frameStats.previous = null;
          audioDrive.wake();
          coDriver.wake();
          portal?.gameplayStart?.();
        } else {
          portal?.gameplayStop?.();
        }
        audioDrive.adjust();
        document.body.classList.toggle("drive", m === "run");
        document.body.classList.toggle("clean", m === "run" && !showHUD);
        get("intro").hidden = m !== "ready";
        get("finish").hidden = m !== "done";
        const crashHidden = m !== "crash" && !((m === "pause" || tuning(m)) && returnMode === "crash");
        if (crashHidden) clearCrashSeq();
        get("crash").hidden = crashHidden;
        get("crash").style.visibility = m === "seat" || m === "mirrors" ? "hidden" : "";
        get("crash").inert = m !== "crash";
        document.body.classList.toggle("impact", !!car?.crashing || car?.wakeAge < 1.32);
        get("hud").hidden = m !== "run" || car.crashing || car.wakeAge < 1.32;
        get("pause").hidden = m !== "pause";
        get("actions").hidden = m === "pause" || tuning(m);
        mirrorPanel.hidden = m !== "mirrors";
        seatPanel.hidden = m !== "seat";
        panel.hidden = m !== "lens";
        get("toast").hidden = true;
        opts.querySelector("path").setAttribute("d", m === "run" ? "M8 5v14m8-14v14" : "M5 5h14M5 12h14M5 19h14");
        opts.querySelector("span").textContent = m === "run" ? "\u041F\u0430\u0443\u0437\u0430" : "\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435";
        if (m !== "run") {
          clearKeys();
          drag = null;
        } else touchLayout?.apply();
        if (m === "pause") {
          showFrames();
          if (returnMode !== "pause") get("pause").querySelector(".menu").scrollTop = 0;
          saveDistance(true);
          get("menuTitle").textContent = returnMode === "run" ? "\u041F\u0430\u0443\u0437\u0430" : "\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435";
          get("resume").textContent = returnMode === "run" ? "\u041F\u0440\u043E\u0434\u043E\u043B\u0436\u0438\u0442\u044C" : "\u0412\u0435\u0440\u043D\u0443\u0442\u044C\u0441\u044F";
        }
        syncDesktopMenu(m);
      }, clearKeys = function() {
        touchLayout?.clear();
        keys.clear();
        readyGas = false;
        document.querySelectorAll(".down").forEach((b) => b.classList.remove("down"));
      }, restartGrid = function() {
        if (mode === "ready" || tuning(mode) || mode === "pause" && returnMode === "ready") return;
        if (movie.active) {
          movie.stop();
          get("moviePanel").addEventListener("close", () => restart(0, false, true), { once: true, signal: lifetime.signal });
          return;
        }
        restart(0, false, true);
      }, restart = function(m = 0, fastStart = false, toGrid = false) {
        if (sprintMode && m !== 0) {
          m = 0;
          fastStart = false;
          toGrid = true;
        }
        if (movie.active) {
          movie.stop();
          return;
        }
        enteringRace = false;
        atGrid = false;
        waitForTriggers = toGrid;
        audioDrive.reset();
        if (!m) trainingIndex = 0;
        saveDistance(true);
        rankedRun = null;
        highWater = 0;
        streamAround(roadStation(m));
        updateLanternWords.reset?.();
        coDriver.reset();
        ghostRecorder.reset();
        ghostVisual.setData(loadGhost(ghostKey()));
        clearKeys();
        resetFrames();
        personal();
        car = newCar(m);
        mark = m;
        lastNote = -1;
        practice = m > 0;
        returnMode = "ready";
        get("crashDistance").textContent = "";
        if (practice && !toGrid) {
          if (fastStart) {
            car.speed = car.u = 110 / 3.6;
            car.gear = car.fromGear = car.nextGear = 3;
            car.rpm = car.u * (activeVehicle.rpmFactor || 30.15) * gearRatios[Math.min(3, gearRatios.length - 1)];
          } else {
            car.speed = car.u = 15;
            car.gear = car.fromGear = car.nextGear = 2;
            car.rpm = 3328;
          }
          for (const w2 of car.wheels) w2.rolling = car.u;
        }
        userYaw = lookUp = userRoll = 0;
        drag = null;
        updateCar.reset();
        resetGlass();
        updSnow.reset();
        roadside.reset();
        poleImpacts.reset();
        ensureChevrons?.reset?.();
        for (const h2 of tracker) put(h2, car);
        if (toGrid) {
          closeDriveHints();
          atGrid = true;
          setMode("run");
          refresh();
          showPioneerHint();
          return;
        }
        setMode(practice ? "run" : "ready");
        if (practice) {
          refresh();
          flash(tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430") + " \xB7 " + unitText(m, "\u043C"));
        }
      }, pause = function() {
        if (mode === "pause" && !get("keySheet").hidden) {
          get("backControls").click();
          return;
        }
        if (mode === "audio") {
          setMode("pause");
          get("openAudio").focus();
          return;
        }
        if (mode === "mirrors") {
          setMode("pause");
          get("openMirrors").focus();
          return;
        }
        if (mode === "seat") {
          setMode("pause");
          get("openSeat").focus();
          return;
        }
        if (mode === "lens") {
          setMode("pause");
          return;
        }
        if (mode === "pause") {
          setMode(returnMode);
          return;
        }
        returnMode = mode;
        setMode("pause");
      }, paintCrash = function() {
        if (endless) {
          saveDistance(true);
          if (!practice && highWater >= 50) {
            if (Math.floor(highWater) > previousBest) saveGhost(ghostKey(), ghostRecorder.finish(), { meters: Math.floor(highWater), car: activeVehicle.id, weather: activeWeather.id });
            if (dailyMeta) recordDailyRun({ day: dailyMeta.day, meters: Math.floor(highWater), time: car.t, car: activeVehicle.id, weather: activeWeather.id, name: driverBook.name });
          }
          get("crashDistance").textContent = practice ? tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430") + " \xB7 " + formatDistance(car.distance) : (Math.floor(highWater) > previousBest ? tr("\u041D\u043E\u0432\u044B\u0439 \u0440\u0435\u043A\u043E\u0440\u0434") + " \xB7 " + formatDistance(highWater) : tr("\u041F\u0440\u043E\u0439\u0434\u0435\u043D\u043E {0}", formatDistance(highWater))) + "  /  " + display(car.t);
        } else get("crashDistance").textContent = tr("\u041F\u0440\u043E\u0439\u0434\u0435\u043D\u043E {0} \u0438\u0437 {1}", Math.floor(driveClamp(car.distance, 0, routeLength)), unitText(routeLength, "\u043C"));
      }, clearCrashSeq = function() {
        if (typeof crashSeqTimers !== "undefined") {
          for (const id of crashSeqTimers) clearTimeout(id);
          crashSeqTimers.length = 0;
        }
        const el = get("crash");
        if (el) el.classList.remove("void-fade", "show-title", "show-rule", "show-dist", "show-actions");
      }, crash = function() {
        const el = get("crash");
        clearCrashSeq();
        paintCrash();
        setMode("crash");
        if (el) {
          void el.offsetWidth;
          crashSeqTimers.push(
            setTimeout(() => el.classList.add("void-fade"), 80),
            setTimeout(() => el.classList.add("show-title"), 1800),
            setTimeout(() => el.classList.add("show-rule"), 3000),
            setTimeout(() => el.classList.add("show-dist"), 3450),
            setTimeout(() => el.classList.add("show-actions"), 4300)
          );
        }
        audioDrive.fatalTail();
      }, paintFinish = function() {
        const record = finishedWithRecord;
        get("finishTitle").textContent = practice ? tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043D\u0430") : tr(record ? "\u041B\u0443\u0447\u0448\u0435\u0435 \u0432\u0440\u0435\u043C\u044F" : "\u0424\u0438\u043D\u0438\u0448") + "  /  " + raceLabel();
        get("total").textContent = display(car.t);
        get("result").textContent = [
          practice ? tr("\u041E\u0442\u0440\u0435\u0437\u043E\u043A {0}", unitText(Math.round(routeLength - mark), "\u043C")) : best ? tr("\u0420\u0435\u043A\u043E\u0440\u0434 {0}", display(best)) : raceLabel(),
          car.maxSlide > 1 ? tr("\u0417\u0430\u043D\u043E\u0441 {0}", unitText(car.maxSlide.toFixed(1), "\u043C")) : tr("\u0411\u0435\u0437 \u0434\u043B\u0438\u043D\u043D\u043E\u0433\u043E \u0437\u0430\u043D\u043E\u0441\u0430"),
          car.bestAngle > 0.1 ? tr("\u0423\u0433\u043E\u043B \u0434\u043E {0}\xB0", Math.round(car.bestAngle * 180 / PI)) : ""
        ].filter(Boolean).join("   \xB7   ");
      }, finish = function() {
        if (!practice && !endless) rankedRun?.finish(car.t);
        rankedRun = null;
        finishedWithRecord = !practice && (!best || car.t < best);
        if (finishedWithRecord) {
          best = driverBook.improve(recordKey(), car.t, false);
          saveGhost(ghostKey(), ghostRecorder.finish(), { time: car.t, car: activeVehicle.id, weather: activeWeather.id });
          portal?.happyTime?.();
        }
        if (!practice && dailyMeta) {
          recordDailyRun({ day: dailyMeta.day, meters: routeLength, time: car.t, car: activeVehicle.id, weather: activeWeather.id, name: driverBook.name });
        }
        paintFinish();
        setMode("done");
      }, introGo = function() {
        if (mode === "ready") {
          atGrid = true;
          enteringRace = true;
          setMode("run");
          mark = 0;
          if (atGrid) {
            refresh();
            if (showHUD) {
              hudHint.hidden = phoneLayout;
              if (musicHint) {
                introVariant = Math.floor(Math.random() * rallyInvites.length);
                renderRallyInvite();
                musicHint.hidden = false;
              }
            }
          }
        }
      }, toggleAssist = function() {
        if (!phoneLayout) return;
        saveDistance(true);
        assisted = !assisted;
        get("assist").setAttribute("aria-pressed", String(assisted));
        get("assist").textContent = tr("\u041F\u043E\u043C\u043E\u0449\u044C \u0432 \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0438");
        if (car && (car.distance > 0 || endless && car.t > 0) && returnMode === "run") {
          practice = true;
          mark = Math.max(0, mark);
        }
        personal();
      }, driverWipe = function() {
        if (mode === "ready" || mode === "pause" && returnMode === "ready") return;
        if (mode === "pause") setMode(returnMode);
        if (mode !== "run") return;
        setWipersEnabled(!wipersOn);
        if (wipersOn) {
          if (wipeNow(car.t)) movie.wiped();
          flash(tr("Дворники вкл. (E)"));
        } else {
          flash(tr("Дворники выкл. (E)"));
        }
      }, selectHUD = function() {
        closeDriveHints();
        showHUD = !showHUD;
        get("hidehud").setAttribute("aria-pressed", String(showHUD));
        document.body.classList.toggle("clean", mode === "run" && !showHUD);
        if (showHUD && car) refresh();
      }, screenFallback = function() {
        if (lifetime.signal.aborted) return;
        if (!handheld || appMode()) {
          flash(tr("\u041F\u043E\u043B\u043D\u044B\u0439 \u044D\u043A\u0440\u0430\u043D \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0432 \u044D\u0442\u043E\u043C \u043E\u043A\u043D\u0435"));
          return;
        }
        if (mode === "run") pause();
        const dialog = get("screenHelp"), paragraphs = dialog.querySelectorAll("p");
        dialog.dir = langCode() === "ar" ? "rtl" : "ltr";
        if (!iosGame) {
          get("screenHeading").textContent = tr("\u041E\u0442\u043A\u0440\u043E\u0439 \u0438\u0433\u0440\u0443 \u0432 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435");
          paragraphs[0].textContent = tr("\u0412 \u044D\u0442\u043E\u043C \u043E\u043A\u043D\u0435 \u043F\u043E\u043B\u043D\u044B\u0439 \u044D\u043A\u0440\u0430\u043D \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D. \u041E\u0442\u043A\u0440\u043E\u0439 \u0441\u0441\u044B\u043B\u043A\u0443 \u0432 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435 \u0442\u0435\u043B\u0435\u0444\u043E\u043D\u0430 \u0438 \u043F\u043E\u043F\u0440\u043E\u0431\u0443\u0439 \u0441\u043D\u043E\u0432\u0430.");
          paragraphs[1].hidden = true;
        }
        copyGame.hidden = location.protocol !== "https:";
        copyGame.textContent = tr("\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0441\u044B\u043B\u043A\u0443");
        if (!dialog.open) dialog.showModal();
      }, syncGraphics = function() {
        const h2 = lightPhone && !visibleFrame.x ? Math.round(684 * (1 - visibleFrame.y - visibleFrame.top)) : 684;
        displayModes.compact.label = h2 + "p";
        const item = graphicsSelect.querySelector('[value="compact"]');
        const label = h2 + "p \xB7 1216 \xD7 " + h2;
        if (item.textContent !== label) item.textContent = label;
        graphicsSelect.value = displayMode;
        get("scaleLabel").textContent = displayModes[displayMode].label;
      }, goStraight = function(fastStart = false) {
        if (fastStart) {
          const start = rally.fastEntry();
          if (start !== null) {
            restart(start, true);
            if (mode === "run") flash(tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430 \xB7 \u0420\u0430\u0437\u0433\u043E\u043D \u0441 \u0445\u043E\u0434\u0430 \xB7 W \u0434\u043B\u044F \u0433\u0430\u0437\u0430"));
            return;
          }
        }
        const bend = rally.bendsBetween(0, 3500).find((b) => b.afterStraight);
        if (bend) restart(Math.floor(bend.start - 225));
      }, nextTraining = function() {
        if (movie.active || !endless || !(mode === "ready" || practice && (mode === "run" || mode === "crash"))) return;
        const [kind, label] = [
          ["rose", "\u0420\u043E\u0437\u043E\u0432\u044B\u0435 \u0444\u043E\u043D\u0430\u0440\u0438"],
          ["dark", "\u0414\u0432\u0430 \u0444\u043E\u043D\u0430\u0440\u044F"],
          ["crest", "\u0417\u0430\u0442\u044F\u0436\u043D\u043E\u0439 \u043F\u043E\u0434\u044A\u0451\u043C"],
          ["opening", "\u041F\u0440\u043E\u0441\u0432\u0435\u0442 \u0432 \u043B\u0435\u0441\u0443"],
          ["narrow", "\u0423\u0437\u043A\u0430\u044F \u043F\u0440\u044F\u043C\u0430\u044F"],
          ["wide", "\u0428\u0438\u0440\u043E\u043A\u0430\u044F \u043F\u0440\u044F\u043C\u0430\u044F"]
        ][trainingIndex++ % 6];
        let s = null;
        if (kind === "rose") {
          for (let b = 0; b < 6; b++) {
            const i = lampSection(b).pinkStart;
            if (i !== null) {
              s = lampSite(i) - 38;
              break;
            }
          }
        } else if (kind === "dark") {
          const i = lampSection(0).sparse;
          s = 0.5 * (lampSite(i) + lampSite(i + 1)) - 150;
        } else s = rally.practiceSite(kind);
        if (!(s > 0)) return;
        restart(Math.floor(trackDistance(s)));
        flash(tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430 \xB7 {0} \xB7 N \u0434\u043B\u044F \u0441\u043C\u0435\u043D\u044B", tr(label)));
      }, newCourse = function() {
        goCourse("#rally=" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0").toUpperCase());
      }, cameraRange = function(id, field, unit = "%", target = driverCamera) {
        const mirrors = target !== driverCamera;
        const slider = get(id), value = get(id + "Value"), key = (mirrors ? "sever2500.mirrors." : "sever600.camera.") + field;
        const lo = +slider.min, hi = +slider.max, step = +slider.step, seat = !mirrors && unit !== "%";
        const percent = (n) => 100 * (n - lo) / (hi - lo) + "%";
        slider.value = slider.defaultValue;
        slider.style.setProperty("--home", percent(+slider.defaultValue));
        if (seat || mirrors) slider.title = "\u0414\u0432\u043E\u0439\u043D\u043E\u0439 \u0449\u0435\u043B\u0447\u043E\u043A \u0434\u043B\u044F \u0441\u0431\u0440\u043E\u0441\u0430";
        try {
          const saved = localStorage.getItem(key);
          if (saved !== null && saved.trim() !== "" && +saved >= lo && +saved <= hi && Number.isInteger((+saved - lo) / step)) slider.value = String(+saved);
        } catch {
        }
        function apply(save) {
          const level = Number(slider.value);
          target[field] = seat || mirrors ? level : level / 100;
          if (mirrors) updateCar.setMirrors(target.height, target.size);
          slider.style.setProperty("--level", percent(level));
          value.value = (lo < 0 && level > 0 ? "+" : "") + (unit.startsWith(" ") ? unitText(level, unit.trim()) : localNumber(level) + unit);
          slider.setAttribute("aria-valuetext", value.value);
          dirty = true;
          if (save) try {
            localStorage.setItem(key, String(level));
          } catch {
          }
        }
        if (seat) repaintRanges.push(() => apply(false));
        function reset() {
          slider.value = slider.defaultValue;
          apply(true);
        }
        slider.oninput = () => {
          apply(true);
          if (seat) lens();
        };
        slider.ondblclick = () => {
          reset();
          if (seat) lens();
        };
        apply(false);
        return reset;
      }, showSpeedFields = function(save = false, source = null) {
        if (+speedEnd.value - +speedStart.value < 5) {
          if (source === speedEnd) speedStart.value = +speedEnd.value - 5;
          else speedEnd.value = +speedStart.value + 5;
        }
        speedFocal.max = driverCamera.focal;
        speedFocal.disabled = driverCamera.focal <= 14;
        speedFocal.value = min(+speedFocal.value, driverCamera.focal);
        speedLens.start = +speedStart.value;
        speedLens.end = +speedEnd.value;
        speedLens.wide = +speedFocal.value;
        const on = speedLens.enabled;
        get("speedLensEnabled").textContent = tr(on ? "\u0412\u043A\u043B." : "\u0412\u044B\u043A\u043B.");
        get("speedLensEnabled").setAttribute("aria-pressed", String(on));
        for (const field of [...speedFields, speedPreview]) {
          const range = +field.max - +field.min;
          const pct = (v) => (range ? 100 * driveClamp((v - field.min) / range, 0, 1) : 0) + "%";
          field.style.setProperty("--level", pct(+field.value));
          field.style.setProperty("--home", pct(+field.defaultValue));
          const label = field === speedFocal ? mmText(+field.value) : unitText(field.value, "\u043A\u043C/\u0447");
          get(field.id + "Value").value = label;
          field.setAttribute("aria-valuetext", label);
        }
        get("speedLensRange").textContent = speedFocal.disabled ? tr("14 \u043C\u043C \u2014 \u0441\u0430\u043C\u044B\u0439 \u0448\u0438\u0440\u043E\u043A\u0438\u0439 \u0443\u0433\u043E\u043B. \u0423\u0432\u0435\u043B\u0438\u0447\u044C \u0431\u0430\u0437\u043E\u0432\u043E\u0435 \u0444\u043E\u043A\u0443\u0441\u043D\u043E\u0435 \u0432\u043E \u0432\u043A\u043B\u0430\u0434\u043A\u0435 \xAB\u041F\u043E\u0441\u0430\u0434\u043A\u0430\xBB.") : tr("\u041E\u0442 {0} \u0434\u043E {1}. \u041C\u0435\u043D\u044C\u0448\u0435 \u043C\u0438\u043B\u043B\u0438\u043C\u0435\u0442\u0440\u043E\u0432 \u2014 \u0448\u0438\u0440\u0435 \u043A\u0430\u0434\u0440.", mmText(driverCamera.focal), mmText(speedLens.wide));
        get("speedLensValue").value = mmText(focalAtSpeed(+speedPreview.value));
        if (save) try {
          for (const field of speedFields) localStorage.setItem(speedStore + field.id, field.value);
          localStorage.setItem(speedStore + "speedEnabled", on ? "1" : "0");
        } catch {
        }
        if (mode === "seat") previewKmh = get("speedPane").hidden ? 0 : +speedPreview.value;
        dirty = true;
      }, chooseSeatTab = function(speed) {
        get("seatTab").setAttribute("aria-pressed", String(!speed));
        get("speedLensTab").setAttribute("aria-pressed", String(speed));
        get("seatBase").hidden = speed;
        get("speedPane").hidden = !speed;
        get("resetSeat").title = tr(speed ? "\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435 \u043D\u0430 \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u0438" : "\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C \u043F\u043E\u0441\u0430\u0434\u043A\u0443 \u0438 \u0431\u0430\u0437\u043E\u0432\u044B\u0439 \u043E\u0431\u044A\u0435\u043A\u0442\u0438\u0432");
        seatPanel.scrollTop = 0;
        showSpeedFields();
      }, showMirror = function(side) {
        inspectMirror = side;
        for (const [id, k] of mirrorViews) get(id).setAttribute("aria-pressed", String(k === side));
        lens();
      }, lens = function() {
        const vals = lensInputs.map((v) => {
          v.style.setProperty("--level", v.value + "%");
          v.previousElementSibling.querySelector("output").value = v.value + "%";
          return +v.value;
        });
        applyLens(bypass ? [0, 0, 0] : vals);
        dirty = true;
        panel.classList.toggle("bypass", bypass);
        get("compareLens").setAttribute("aria-pressed", String(bypass));
        get("compareLens").innerHTML = (bypass ? "\u0412\u0435\u0440\u043D\u0443\u0442\u044C \u044D\u0444\u0444\u0435\u043A\u0442\u044B" : "\u0411\u0435\u0437 \u044D\u0444\u0444\u0435\u043A\u0442\u043E\u0432") + " <kbd>B</kbd>";
      }, unfocus = function() {
        audioDrive.stop();
        clearKeys();
        drag = null;
        if (mode === "run") pause();
      }, makeTouchLayout = function() {
        const keysByName = { KeyA: "\u0412\u043B\u0435\u0432\u043E", KeyD: "\u0412\u043F\u0440\u0430\u0432\u043E", Space: "\u0420\u0443\u0447\u043D\u0438\u043A", KeyS: "\u0422\u043E\u0440\u043C\u043E\u0437", KeyW: "\u0413\u0430\u0437" };
        const keyCodes = Object.keys(keysByName);
        const originals = new Map(keyCodes.map((k) => [k, get("touch").querySelector("[data-key=" + k + "]")]));
        keysByName.Steer = "\u0420\u0443\u043B\u044C";
        keysByName.Throttle = "\u0413\u0430\u0437";
        const codes = Object.keys(keysByName);
        const clamp2 = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
        const storageKey = prefs + "touch-layout.1";
        const clean = (data) => {
          const layout = { left: data?.left === true, steer: data?.steer === true, gas: data?.gas === true };
          for (const k of codes) {
            const d = data?.[k];
            const s = layout[k] = { size: 100, fade: 0 };
            if (Number.isFinite(d?.size)) s.size = clamp2(d.size, 75, 175);
            if (Number.isFinite(d?.fade)) s.fade = clamp2(d.fade, 0, 80);
            if (Number.isFinite(d?.x) && Number.isFinite(d?.y)) {
              s.x = clamp2(d.x, 0, 1);
              s.y = clamp2(d.y, 0, 1);
            }
          }
          return layout;
        };
        let saved = clean(), draft, selected = "KeyW", held = null;
        try {
          saved = clean(JSON.parse(localStorage.getItem(storageKey)));
        } catch {
        }
        const unchanged = (cfg) => !cfg.left && !cfg.steer && !cfg.gas && codes.every((k) => cfg[k].size === 100 && !cfg[k].fade && cfg[k].x == null);
        const icon = (path) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
        const axes = { Steer: 0, Throttle: 0 }, owners = /* @__PURE__ */ new Map();
        function drawAxis(el, key, value) {
          const steer = key === "Steer";
          const position2 = steer ? (value + 1) * 50 : value * 100;
          el.style.setProperty("--pos", position2 + "%");
          el.style.setProperty("--start", (steer ? Math.min(position2, 50) : 0) + "%");
          el.style.setProperty("--length", (steer ? Math.abs(position2 - 50) : position2) + "%");
          if (el.hasAttribute("aria-valuenow")) el.setAttribute("aria-valuenow", Math.round(value * 100));
        }
        function releaseAxis(key) {
          const handle = owners.get(key);
          if (!handle) return;
          const { el, id } = handle;
          owners.delete(key);
          axes[key] = 0;
          el.classList.remove("engaged");
          drawAxis(el, key, 0);
          if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
        }
        function centerAxes() {
          releaseAxis("Throttle");
          releaseAxis("Steer");
        }
        for (const key of ["Steer", "Throttle"]) {
          let moveAxis = function(e) {
            const handle = owners.get(key);
            if (!handle || e.pointerId !== handle.id) return;
            const r = handle.track;
            const fraction = steering ? (e.clientX - r.left) / r.width : (r.bottom - e.clientY) / r.height;
            const raw = steering ? 2 * fraction - 1 : fraction;
            const dead = steering ? 0.045 : 0.025;
            const value = Math.sign(raw) * clamp2((Math.abs(raw) - dead) / (1 - dead), 0, 1);
            if (Number.isFinite(value)) {
              axes[key] = value;
              drawAxis(el, key, value);
            }
          };
          const steering = key === "Steer", el = document.createElement("button");
          el.type = "button";
          el.className = "touchAxis";
          el.dataset.key = key;
          el.hidden = true;
          el.setAttribute("aria-label", keysByName[key]);
          el.setAttribute("role", "slider");
          el.setAttribute("aria-valuemin", steering ? -100 : 0);
          el.setAttribute("aria-valuemax", "100");
          el.setAttribute("aria-orientation", steering ? "horizontal" : "vertical");
          el.setAttribute("aria-valuenow", "0");
          el.innerHTML = '<i class="axisRail"><i class="axisFill"></i><i class="axisThumb"></i></i>' + (steering ? icon("M14 6l-6 6 6 6") + icon("M10 6l6 6-6 6") : icon("M6 17l6-6 6 6M6 10l6-6 6 6"));
          drawAxis(el, key, 0);
          originals.get(steering ? "KeyA" : "KeyW").parentElement.append(el);
          originals.set(key, el);
          el.onpointerdown = (e) => {
            if (mode !== "run" || el.hidden || owners.has(key) || e.button !== 0 || car.crashing || window.pioneer.open) return;
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            audioDrive.wake();
            owners.set(key, { el, id: e.pointerId, track: el.firstElementChild.getBoundingClientRect() });
            el.classList.add("engaged");
            moveAxis(e);
          };
          el.onpointermove = moveAxis;
          el.onpointerup = el.onlostpointercapture = el.onpointercancel = (e) => {
            if (owners.get(key)?.id === e.pointerId) releaseAxis(key);
          };
          el.oncontextmenu = (e) => e.preventDefault();
        }
        function active(cfg, key) {
          if (key === "Steer") return cfg.steer;
          if (key === "Throttle") return cfg.gas;
          if (key === "KeyA" || key === "KeyD") return !cfg.steer;
          if (key === "KeyW") return !cfg.gas;
          return true;
        }
        function labels() {
          const notes = get("keySheet").querySelectorAll("dd");
          notes[0].textContent = tr(saved.steer ? "\u0412\u0435\u0434\u0438 \u0432\u043B\u0435\u0432\u043E \u0438\u043B\u0438 \u0432\u043F\u0440\u0430\u0432\u043E" : "\u041A\u043D\u043E\u043F\u043A\u0438 \u0441\u043E \u0441\u0442\u0440\u0435\u043B\u043A\u0430\u043C\u0438");
          notes[1].textContent = tr(saved.gas ? "\u0412\u0435\u0434\u0438 \u0432\u0432\u0435\u0440\u0445 \u0434\u043B\u044F \u0440\u0430\u0437\u0433\u043E\u043D\u0430" : "\u041A\u043D\u043E\u043F\u043A\u0438 \u043F\u0435\u0434\u0430\u043B\u0435\u0439");
        }
        const opener = document.createElement("button");
        opener.id = "editTouch";
        opener.type = "button";
        opener.setAttribute("aria-haspopup", "dialog");
        opener.setAttribute("aria-controls", "touchEditor");
        opener.innerHTML = icon("M3 5h7v6H3zM14 5h7v6h-7zM3 15h18v4H3z") + "<span>\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u043D\u0430 \u044D\u043A\u0440\u0430\u043D\u0435</span>" + icon("m9 6 6 6-6 6");
        get("openControls").after(opener);
        const stage = document.createElement("div"), dialog = document.createElement("dialog");
        stage.id = "touchArea";
        stage.setAttribute("aria-hidden", "true");
        dialog.id = "touchEditor";
        dialog.innerHTML = `<div id="touchTools">
   <div class="touchHeader">
    <div class="touchTitle"><strong id="touchName"></strong><small id="touchHow"></small></div>
    <button id="swapTouch">${icon("M3 8h18m-4-4 4 4-4 4M21 16H3m4-4-4 4 4 4")}</button>
    <button id="resetTouch">${icon("M4 4v6h6M4 10a8.3 8.3 0 1 1 1 7")}<span></span></button>
    <button id="cancelTouch">${icon("M6 6l12 12M6 18 18 6")}<span></span></button>
    <button id="saveTouch">${icon("m4 12 5 5L20 6")}<span></span></button>
   </div>
   <div class="touchRanges">
     <label><span></span><output for="editSize"></output><input type="range" id="editSize" min="75" max="175" step="5"></label>
     <label><span></span><output for="editOpacity"></output><input type="range" id="editOpacity" min="0" max="80" step="5"></label>
   </div>
   <div class="touchModes">
    <button type="button" id="steerMode"><span></span><i aria-hidden="true"></i></button>
    <button type="button" id="gasMode"><span></span><i aria-hidden="true"></i></button>
   </div>
  </div>`;
        document.body.append(stage, dialog);
        const size = get("editSize"), fade = get("editOpacity"), buttons = /* @__PURE__ */ new Map();
        const valueOf = (input) => +input.value;
        const bounds = () => stage.getBoundingClientRect();
        function metrics() {
          const a = bounds(), w2 = innerWidth, h2 = innerHeight;
          const width = w2 <= 560 ? clamp2(0.158 * w2, 45, 75) : clamp2(Math.min(0.16 * w2, 0.118 * h2 + 0.04 * w2), 48, 108);
          return { a, width, height: clamp2(0.16 * h2, 54, 80), gap: clamp2(w2 * 0.011, 4, 12) };
        }
        function layoutFor(cfg, m) {
          const { a, width, height, gap } = m, boxes = {};
          const steering = cfg.steer ? ["Steer"] : ["KeyA", "KeyD"];
          const pedals = ["Space", "KeyS", cfg.gas ? "Throttle" : "KeyW"];
          const order = cfg.left ? [...pedals.reverse(), ...steering] : [...steering, ...pedals];
          const split = cfg.left ? pedals.length : steering.length;
          for (const k of order) {
            const scale = cfg[k].size / 100;
            const horizontal = k === "Steer", vertical = k === "Throttle";
            const gasWidth = clamp2(width * 0.84, 48, 74);
            const wheelWidth = Math.min(clamp2(2.42 * width, 134, 248), a.width - 3 * gap - width * 2 - (cfg.gas ? gasWidth : width) - 1);
            const baseW = horizontal ? wheelWidth : vertical ? gasWidth : width;
            const baseH = vertical ? clamp2(height * 2.35, 120, 188) : height + (k === "KeyW" ? 8 : 0);
            const w2 = clamp2(baseW * scale, horizontal ? 110 : 44, a.width);
            const h2 = clamp2(baseH * scale, vertical ? 92 : 44, a.height);
            boxes[k] = { x: 0, y: a.height - h2, w: w2, h: h2 };
          }
          let start = 0, end = a.width;
          const slot = (k) => cfg[k].x == null || k === "Steer" || k === "Throttle" ? boxes[k].w : width;
          for (const k of order.slice(0, split)) {
            boxes[k].x = start;
            start += slot(k) + gap;
          }
          for (const k of order.slice(split).reverse()) {
            end -= slot(k);
            boxes[k].x = end;
            end -= gap;
          }
          const placed = [];
          for (const k of [...order].sort((a2, b) => Number(cfg[a2].x != null) - Number(cfg[b].x != null))) {
            const box = boxes[k], { w: w2, h: h2 } = box, dx = a.width - w2, dy = a.height - h2;
            const x = cfg[k].x == null ? clamp2(box.x, 0, dx) : cfg[k].x * dx;
            const y = cfg[k].y == null ? dy : cfg[k].y * dy;
            const xs = [x, 0, dx], ys = [y, 0, dy];
            for (const p of placed) {
              xs.push(p.x - w2 - 4, p.x + p.w + 4);
              ys.push(p.y - h2 - 4, p.y + p.h + 4);
            }
            let best2 = Infinity;
            for (const u2 of xs) for (const v of ys) {
              if (u2 < 0 || u2 > dx || v < 0 || v > dy) continue;
              const d = (u2 - x) ** 2 + (v - y) ** 2;
              if (d >= best2 || placed.some((p) => u2 < p.x + p.w + 3.99 && u2 + w2 + 3.99 > p.x && v < p.y + p.h + 3.99 && v + h2 + 3.99 > p.y)) continue;
              box.x = u2;
              box.y = v;
              best2 = d;
            }
            if (best2 === Infinity) {
              if (cfg.steer || cfg.gas) {
                const minWidth = (code) => code === "Steer" ? 100 : 44;
                const sum = (fn) => order.reduce((n, code) => n + fn(code), 0);
                const spare = a.width - 4 * (order.length - 1) - sum(minWidth);
                if (spare >= 0) {
                  const ratio = Math.min(1, spare / Math.max(1, sum((code) => boxes[code].w - minWidth(code))));
                  let origin = 0;
                  for (const code of order) {
                    const item = boxes[code];
                    item.w = minWidth(code) + (item.w - minWidth(code)) * ratio;
                    item.x = origin;
                    item.y = a.height - item.h;
                    origin += item.w + 4;
                  }
                  break;
                }
              }
              const cols = a.width >= a.height ? 3 : 2, rows = Math.ceil(order.length / cols);
              const cw = (a.width + 4) / cols, ch = (a.height + 4) / rows;
              order.forEach((code, i) => {
                const b = boxes[code];
                b.w = Math.min(b.w, cw - 4);
                b.h = Math.min(b.h, ch - 4);
                b.x = i % cols * cw + (i % cols === cols - 1 ? cw - 4 - b.w : 0);
                b.y = a.height - b.h - Math.floor(i / cols) * ch;
              });
              break;
            }
            placed.push(box);
          }
          return boxes;
        }
        function position(el, box, area2) {
          el.style.left = area2.left + box.x + "px";
          el.style.top = area2.top + box.y + "px";
        }
        function render(cfg, targets, preview) {
          const m = metrics(), boxes = layoutFor(cfg, m);
          for (const [k, el] of targets) {
            const b = boxes[k], s = cfg[k];
            el.hidden = !b;
            if (!b) continue;
            position(el, b, m.a);
            el.style.width = b.w + "px";
            el.style.height = b.h + "px";
            el.style.opacity = String(1 - s.fade / 100);
            el.style.setProperty("--keyScale", String(Math.min(b.w / m.width, b.h / m.height, s.size / 100)));
            if (preview) el.setAttribute("aria-pressed", String(k === selected));
          }
          if (!preview) {
            const byHeight = Object.values(boxes).sort((a, b) => b.y - a.y);
            for (const id of ["speedo", "status"]) {
              let floor = m.height + 15;
              for (const b of byHeight) {
                if (id === "speedo" ? b.x > 142 : b.x + b.w < m.a.width - 142) continue;
                const top = m.a.height - b.y;
                if (top > floor - 8 && top - b.h < floor + 48) floor = top + 10;
              }
              get(id).style.bottom = "calc(var(--edgeB) + " + floor + "px)";
            }
          }
        }
        function apply() {
          labels();
          const custom = !unchanged(saved);
          get("touch").classList.toggle("freeKeys", custom);
          if (custom) render(saved, originals, false);
          else {
            for (const [k, b] of originals) {
              b.hidden = !active(saved, k);
              if (!b.hidden) b.removeAttribute("style");
            }
            for (const id of ["speedo", "status"]) get(id).style.removeProperty("bottom");
          }
        }
        function select(k) {
          selected = k;
          get("touchName").textContent = tr(keysByName[k]);
          size.value = draft[k].size;
          fade.value = draft[k].fade;
          for (const range of [size, fade]) {
            range.previousElementSibling.textContent = range.value + "%";
            range.style.setProperty("--fill", 100 * (valueOf(range) - range.min) / (range.max - range.min) + "%");
          }
          get("swapTouch").setAttribute("aria-pressed", String(draft.left));
          get("steerMode").setAttribute("aria-pressed", String(draft.steer));
          get("gasMode").setAttribute("aria-pressed", String(draft.gas));
          render(draft, buttons, true);
        }
        function move(e) {
          if (!held || held.id !== e.pointerId) return;
          const rect = held.rect, area2 = held.area;
          const x = clamp2(rect.left - area2.left + e.clientX - held.startX, 0, area2.width - rect.width);
          const y = clamp2(rect.top - area2.top + e.clientY - held.startY, 0, area2.height - rect.height);
          if (Math.hypot(e.clientX - held.startX, e.clientY - held.startY) < 3 && !held.pos) return;
          held.pos = { x: x / Math.max(1, area2.width - rect.width), y: y / Math.max(1, area2.height - rect.height) };
          position(held.el, { x, y }, area2);
        }
        function release(commit) {
          if (!held) return;
          const item = held;
          held = null;
          item.el.classList.remove("moving");
          if (item.el.hasPointerCapture(item.id)) item.el.releasePointerCapture(item.id);
          if (commit && item.pos) Object.assign(draft[selected], item.pos);
          select(selected);
        }
        for (const [k, original] of originals) {
          const el = original.cloneNode(true);
          el.classList.add("editKey");
          el.type = "button";
          if (el.classList.contains("touchAxis")) {
            for (const attr of ["role", "aria-orientation", "aria-valuemin", "aria-valuemax", "aria-valuenow"]) el.removeAttribute(attr);
            drawAxis(el, k, k === "Steer" ? 0 : 0.4);
          }
          el.onpointerdown = (e) => {
            if (held || e.button !== 0) return;
            e.preventDefault();
            select(k);
            el.setPointerCapture(e.pointerId);
            held = { el, id: e.pointerId, startX: e.clientX, startY: e.clientY, rect: el.getBoundingClientRect(), area: bounds() };
            el.classList.add("moving");
          };
          el.onpointermove = move;
          el.onpointerup = (e) => {
            if (held?.id === e.pointerId) {
              move(e);
              release(true);
            }
          };
          el.onpointercancel = el.onlostpointercapture = (e) => {
            if (held?.id === e.pointerId) release(false);
          };
          el.onclick = (e) => {
            if (!held && e.detail === 0) select(k);
          };
          buttons.set(k, el);
          dialog.append(el);
        }
        function label(el, key) {
          el.title = tr(key);
          el.setAttribute("aria-label", tr(key));
          const span = el.querySelector("span");
          if (span) span.textContent = tr(key);
        }
        function open() {
          if (mode !== "pause" || dialog.open) return;
          clearKeys();
          drag = null;
          draft = clean(saved);
          dialog.setAttribute("aria-label", tr("\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u043D\u0430 \u044D\u043A\u0440\u0430\u043D\u0435"));
          get("touchHow").textContent = tr("\u041A\u043E\u0441\u043D\u0438\u0441\u044C \u0438\u043B\u0438 \u043F\u0435\u0440\u0435\u0442\u0430\u0449\u0438");
          label(get("steerMode"), "\u0421\u043B\u0430\u0439\u0434\u0435\u0440 \u0440\u0443\u043B\u044F");
          label(get("gasMode"), "\u0421\u043B\u0430\u0439\u0434\u0435\u0440 \u0433\u0430\u0437\u0430");
          for (const [key, b] of buttons) label(b, keysByName[key]);
          for (const [id, title] of [["resetTouch", "\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C"], ["cancelTouch", "\u041E\u0442\u043C\u0435\u043D\u0430"], ["saveTouch", "\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C"], ["swapTouch", "\u041F\u043E\u043C\u0435\u043D\u044F\u0442\u044C \u0441\u0442\u043E\u0440\u043E\u043D\u044B"]]) label(get(id), title);
          for (const [el, title] of [[size, "\u0420\u0430\u0437\u043C\u0435\u0440"], [fade, "\u041F\u0440\u043E\u0437\u0440\u0430\u0447\u043D\u043E\u0441\u0442\u044C"]]) {
            el.setAttribute("aria-label", tr(title));
            el.parentElement.firstChild.textContent = tr(title);
          }
          get("pause").classList.add("editingTouch");
          dialog.showModal();
          select(draft.gas ? "Throttle" : "KeyW");
        }
        function finish2(save) {
          release(false);
          if (save) {
            saved = clean(draft);
            try {
              if (unchanged(saved)) localStorage.removeItem(storageKey);
              else localStorage.setItem(storageKey, JSON.stringify(saved));
            } catch {
              get("editTouch").querySelector("span").textContent = tr("\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u043D\u0430 \u044D\u043A\u0440\u0430\u043D\u0435") + " \xB7 " + tr("\u0422\u043E\u043B\u044C\u043A\u043E \u043D\u0430 \u0432\u0440\u0435\u043C\u044F \u0438\u0433\u0440\u044B");
            }
            apply();
          }
          draft = null;
          clearKeys();
          dialog.close();
          get("pause").classList.remove("editingTouch");
          opener.focus({ preventScroll: true });
        }
        for (const [id, key, on, off] of [["steerMode", "steer", "Steer", "KeyA"], ["gasMode", "gas", "Throttle", "KeyW"]]) {
          get(id).onclick = () => {
            release(false);
            draft[key] = !draft[key];
            select(draft[key] ? on : off);
          };
        }
        opener.onclick = open;
        dialog.oncancel = (e) => {
          e.preventDefault();
          finish2(false);
        };
        get("cancelTouch").onclick = () => finish2(false);
        get("saveTouch").onclick = () => finish2(true);
        get("resetTouch").onclick = () => {
          release(false);
          draft = clean();
          select("KeyW");
        };
        get("swapTouch").onclick = () => {
          release(false);
          draft.left = !draft.left;
          for (const k of codes) if (draft[k].x != null) draft[k].x = 1 - draft[k].x;
          select(selected);
        };
        size.oninput = fade.oninput = () => {
          release(false);
          draft[selected].size = valueOf(size);
          draft[selected].fade = valueOf(fade);
          select(selected);
        };
        const refreshLayout = () => {
          if (dialog.open) {
            release(false);
            select(selected);
          } else if (!unchanged(saved)) apply();
        };
        watchWindow("resize", () => {
          centerAxes();
          refreshLayout();
        });
        watchWindow("blur", () => release(false));
        if (window.ResizeObserver) {
          const ro = new ResizeObserver(refreshLayout);
          ro.observe(stage);
          lifetime.signal.addEventListener("abort", () => ro.disconnect(), { once: true });
        }
        return { apply, axes, clear: centerAxes, labels, get steering() {
          return owners.has("Steer");
        } };
      }, deviceToken = function(p) {
        return JSON.stringify([p.id, p.index]);
      }, makePadInput = function(cfg, notify) {
        const actions = ["hand", "wipe", "pause", "restart"];
        const down = [], blocked = [], edge = [];
        let current2 = null, waiting = false, capturing = "", error2 = "";
        let deviceId = "", deviceKey = "";
        const same = (p) => p && current2 && p.index === current2.index && p.id === current2.id;
        const unit = (x) => Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;
        const range = (x, percent) => {
          const z = Math.min(0.99, unit(percent / 100));
          return Math.max(0, (unit(x) - z) / (1 - z));
        };
        function cancel() {
          if (capturing) waiting = true;
          capturing = error2 = "";
        }
        function reset() {
          cancel();
          down.length = blocked.length = edge.length = 0;
          current2 = null;
          waiting = false;
          clearKeys();
        }
        function capture(action) {
          if (!actions.includes(action)) return false;
          if (!current2) {
            error2 = "\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438 \u0433\u0435\u0439\u043C\u043F\u0430\u0434 \u0438\u043B\u0438 \u0432\u044B\u0431\u0435\u0440\u0438 \u043A\u043B\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u0443";
            return false;
          }
          capturing = action;
          error2 = "";
          return true;
        }
        function assign(index) {
          if (index === 6 || index === 7 || index === 16 || index > 127) {
            error2 = "\u0412\u044B\u0431\u0435\u0440\u0438 \u0434\u0440\u0443\u0433\u0443\u044E \u043A\u043D\u043E\u043F\u043A\u0443";
            return false;
          }
          const old = cfg[capturing];
          const other = actions.find((a) => cfg[a] === index);
          if (other) cfg[other] = old;
          cfg[capturing] = index;
          cancel();
          return old !== index;
        }
        function read() {
          let pads = [];
          try {
            pads = Array.from(navigator.getGamepads?.() || []).filter((p) => p && p.connected);
          } catch {
          }
          if (deviceKey !== cfg.device) {
            deviceKey = cfg.device;
            deviceId = "";
            try {
              if (deviceKey) deviceId = JSON.parse(deviceKey)[0];
            } catch {
            }
          }
          const pad = (cfg.device && cfg.mode === "gamepad" ? pads.find((p) => deviceToken(p) === cfg.device) || pads.find((p) => p.id === deviceId) : pads.find((p) => p.mapping === "standard") || pads[0]) || null;
          const active = !!pad && cfg.mode !== "keyboard";
          const changed = active ? !same(pad) : !!current2;
          if (changed) {
            const lost = current2 && !pads.some(same);
            reset();
            if (lost) {
              if (mode === "run") pause();
              error2 = "\u0413\u0435\u0439\u043C\u043F\u0430\u0434 \u043E\u0442\u043A\u043B\u044E\u0447\u0451\u043D";
            }
            if (active) {
              current2 = pad;
              waiting = true;
            }
          }
          let steer = 0, gas = 0, brake = 0, hand = 0, rebound = false;
          if (active) {
            const value = (i) => unit(pad.buttons[i]?.value);
            const binding = !!capturing;
            let chosen = -1;
            down.length = blocked.length = edge.length = pad.buttons.length;
            for (let i = 0; i < pad.buttons.length; i++) {
              const held = pad.buttons[i]?.pressed || value(i) > 0.5;
              if (!held) blocked[i] = false;
              else if (changed || binding) blocked[i] = true;
              if (binding && held && !down[i] && chosen < 0) chosen = i;
              edge[i] = held && !down[i] && !blocked[i];
              down[i] = held;
            }
            if (binding) {
              if (chosen >= 0) rebound = assign(chosen);
            } else {
              if (edge[cfg.pause]) pause();
              else if (edge[cfg.restart] && (mode !== "pause" || get("keySheet").hidden)) restartGrid();
              else if (mode === "crash" && edge[0] && !actions.some((a) => cfg[a] === 0)) restartGrid();
              else if (edge[cfg.wipe] && mode === "run") driverWipe();
              const x = pad.axes[0] || 0;
              steer = Math.sign(x) * Math.pow(range(Math.abs(x), cfg.stick), 100 / Math.max(1, cfg.sensitivity));
              gas = range(value(7), cfg.trigger);
              brake = range(value(6), cfg.trigger);
              hand = blocked[cfg.hand] ? 0 : value(cfg.hand);
              if (waitForTriggers) waiting = true;
              if (waiting) {
                if (!gas && !brake) waiting = waitForTriggers = false;
                else gas = brake = 0;
              }
              if (mode === "ready" && (gas > 0.12 || brake > 0.12)) introGo();
            }
          }
          notify({ pads, pad, active, steer, gas, brake, hand, waiting, capturing, error: error2, rebound });
          if (!capturing) error2 = "";
          return active ? { steer, digital: false, throttle: gas, brake, handbrake: hand, assist: assisted } : null;
        }
        return { read, reset, get active() {
          return !!current2;
        }, get capturing() {
          return capturing;
        }, capture, cancel };
      }, makeDesktopPad = function() {
        const defaults = { mode: "auto", device: "", sensitivity: 100, stick: 9, trigger: 5, hand: 5, wipe: 1, pause: 9, restart: 3 };
        const methods = { auto: "\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438", keyboard: "\u041A\u043B\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u0430", gamepad: "\u0413\u0435\u0439\u043C\u043F\u0430\u0434" };
        const actions = { hand: "\u0420\u0443\u0447\u043D\u0438\u043A", wipe: "\u0414\u0432\u043E\u0440\u043D\u0438\u043A\u0438", pause: "\u041F\u0430\u0443\u0437\u0430", restart: "\u0420\u0435\u0441\u0442\u0430\u0440\u0442" };
        const ranges = { sensitivity: ["\u0427\u0443\u0432\u0441\u0442\u0432\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C \u0440\u0443\u043B\u044F", 50, 150], stick: ["\u041C\u0451\u0440\u0442\u0432\u0430\u044F \u0437\u043E\u043D\u0430 \u0441\u0442\u0438\u043A\u0430", 0, 35], trigger: ["\u041C\u0451\u0440\u0442\u0432\u0430\u044F \u0437\u043E\u043D\u0430 \u043A\u0443\u0440\u043A\u043E\u0432", 0, 30] };
        const names = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "LS", "RS", "\u2191", "\u2193", "\u2190", "\u2192"];
        const cfg = { ...defaults };
        try {
          const stored = JSON.parse(readPref("pad.v1", "{}"));
          if (Object.hasOwn(methods, stored.mode)) cfg.mode = stored.mode;
          if (typeof stored.device === "string") cfg.device = stored.device;
          for (const [k, [, lo, hi]] of Object.entries(ranges))
            if (Number.isInteger(stored[k])) cfg[k] = Math.min(hi, Math.max(lo, stored[k]));
          const buttons = Object.keys(actions).map((k) => stored[k]);
          if (new Set(buttons).size === buttons.length && buttons.every((n) => Number.isInteger(n) && n >= 0 && n <= 127 && ![6, 7, 16].includes(n)))
            for (const k in actions) cfg[k] = stored[k];
        } catch {
        }
        const save = () => writePref("pad.v1", JSON.stringify(cfg));
        const sheet = get("keySheet"), list = sheet.querySelector("dl");
        const controls = document.createElement("section");
        controls.id = "padOptions";
        const txt = (k) => `<span data-pad-label="${k}"></span>`;
        controls.innerHTML = `
  <div class="padHeading"><span id="padLabel" data-pad-label="\u0421\u043F\u043E\u0441\u043E\u0431 \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u044F"></span><span id="padConnection" role="status"></span></div>
  <div id="padMethods" role="group" aria-labelledby="padLabel">${Object.entries(methods).map(([m, k]) => `<button type="button" value="${m}" data-pad-label="${k}"></button>`).join("")}</div>
  <p id="padHelp" hidden></p>
  <div id="padDetails" hidden>
   <label id="padDeviceRow">${txt("\u0423\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E")}<select id="padDevice"></select></label>
   <div id="padTest">
    ${[["steer", "\u0420\u0443\u043B\u044C", "\u041B\u0435\u0432\u044B\u0439 \u0441\u0442\u0438\u043A"], ["gas", "\u0413\u0430\u0437", "RT"], ["brake", "\u0422\u043E\u0440\u043C\u043E\u0437", "LT"]].map(([key, title, control]) => `<div>${txt(title)}<strong>${key === "steer" ? txt(control) : control}</strong><i dir="ltr"><b id="pad-${key}"></b></i></div>`).join("")}
   </div>
   <div id="padRanges">${Object.entries(ranges).map(([k, [label, lo, hi]]) => `<label for="pad-${k}">${txt(label)}<input type="range" dir="ltr" id="pad-${k}" min="${lo}" max="${hi}" step="1"><output for="pad-${k}"></output></label>`).join("")}</div>
   <div class="padHeading">${txt("\u041D\u0430\u0437\u043D\u0430\u0447\u0435\u043D\u0438\u0435 \u043A\u043D\u043E\u043F\u043E\u043A")}<button id="padReset" type="button" data-pad-label="\u041F\u043E \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044E"></button></div>
   <div id="padButtons">${Object.entries(actions).map(([k, label]) => `<button type="button" value="${k}">${txt(label)}<bdi></bdi></button>`).join("")}</div>
   <p id="padAction" role="status" hidden></p>
  </div>`;
        list.before(controls);
        const methodsUI = [...get("padMethods").children], bindUI = [...get("padButtons").children];
        const link = get("padConnection"), hint = get("padHelp"), note = get("padAction"), device = get("padDevice");
        const test = ["steer", "gas", "brake"].map((k) => get("pad-" + k));
        const set = (el, text) => {
          if (el.textContent !== text) el.textContent = text;
        };
        const show = (el, y) => {
          if (el.hidden === !!y) el.hidden = !y;
        };
        const rangePaint = (k) => {
          const ctrl = get("pad-" + k);
          ctrl.value = cfg[k];
          ctrl.style.setProperty("--level", (cfg[k] - ctrl.min) / (ctrl.max - ctrl.min) * 100 + "%");
          ctrl.nextElementSibling.value = cfg[k] + "%";
        };
        for (const k in ranges) get("pad-" + k).oninput = (e) => {
          cfg[k] = +e.target.value;
          rangePaint(k);
          save();
        };
        let state = null, deviceKey = "", lastState = "", lost = false;
        function refresh2(s, force = false) {
          state = s;
          if (s.rebound) save();
          if (s.error === "\u0413\u0435\u0439\u043C\u043F\u0430\u0434 \u043E\u0442\u043A\u043B\u044E\u0447\u0451\u043D") {
            lost = true;
            if (mode === "pause") flash(tr(s.error));
          } else if (s.active) lost = false;
          if ((sheet.hidden || mode !== "pause") && !force) {
            lastState = "";
            return;
          }
          const { pad, pads, active, capturing, error: error2, waiting } = s;
          const expanded = active || cfg.mode === "gamepad";
          const nextDevices = JSON.stringify(pads.map((p) => [p.id, p.index, p.mapping]));
          if (force || deviceKey !== nextDevices) {
            deviceKey = nextDevices;
            const options = [new Option(tr("\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438"), "")];
            for (const p of pads) {
              const name = p.id?.replace(/\s*\((?:STANDARD GAMEPAD|Vendor:).*$/i, "") || tr("\u0413\u0435\u0439\u043C\u043F\u0430\u0434 {0}", p.index + 1);
              const sameName = pads.some((q) => q !== p && q.id === p.id);
              options.push(new Option(sameName ? name + " \xB7 " + (p.index + 1) : name, deviceToken(p)));
            }
            if (cfg.device && !options.some((o) => o.value === cfg.device) && !active) options.push(new Option(tr("\u041D\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D"), cfg.device));
            device.replaceChildren(...options);
            device.value = cfg.mode === "auto" ? "" : active && cfg.device ? deviceToken(pad) : cfg.device;
          }
          const key = [cfg.mode, cfg.device, active, pad?.index, waiting, capturing, error2, lost, deviceKey].join("|");
          if (force || s.rebound || lastState !== key) {
            lastState = key;
            for (const btn of methodsUI) btn.setAttribute("aria-pressed", String(btn.value === cfg.mode));
            show(list, !expanded);
            show(get("padDetails"), expanded);
            show(get("padDeviceRow"), cfg.mode === "gamepad" || pads.length > 1);
            set(link, tr("\u0413\u0435\u0439\u043C\u043F\u0430\u0434") + " \xB7 " + tr(pad ? "\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D" : "\u041D\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D"));
            link.classList.toggle("connected", !!pad);
            const help = cfg.mode === "keyboard" ? "" : lost ? tr("\u0413\u0435\u0439\u043C\u043F\u0430\u0434 \u043E\u0442\u043A\u043B\u044E\u0447\u0451\u043D") : !pad ? tr("\u041D\u0430\u0436\u043C\u0438 \u043B\u044E\u0431\u0443\u044E \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0430 \u0433\u0435\u0439\u043C\u043F\u0430\u0434\u0435") : waiting ? tr("\u041E\u0442\u043F\u0443\u0441\u0442\u0438 \u043A\u0443\u0440\u043A\u0438") : "";
            set(hint, help);
            show(hint, !!help);
            for (const b of bindUI) {
              const n = cfg[b.value], pending = capturing === b.value;
              b.disabled = !active;
              b.setAttribute("aria-pressed", String(pending));
              set(b.lastElementChild, pending ? "\u2026" : !pad || pad.mapping === "standard" ? names[n] || tr("\u041A\u043D\u043E\u043F\u043A\u0430 {0}", n) : tr("\u041A\u043D\u043E\u043F\u043A\u0430 {0}", n));
            }
            const message = capturing ? tr(error2 || "\u041D\u0430\u0436\u043C\u0438 \u043A\u043D\u043E\u043F\u043A\u0443\u2026") + "  \xB7  Esc" : "";
            show(note, !!message);
            set(note, message);
          }
          if (expanded) {
            const x = Math.round(50 * s.steer);
            test[0].style.left = 50 + Math.min(x, 0) + "%";
            test[0].style.width = Math.abs(x) + "%";
            test[1].style.width = Math.round(s.gas * 100) + "%";
            test[2].style.width = Math.round(s.brake * 100) + "%";
            for (const b of bindUI) b.classList.toggle("pressed", !!(active && !capturing && pad.buttons[cfg[b.value]]?.pressed));
          }
        }
        const input = makePadInput(cfg, refresh2);
        function change() {
          save();
          input.reset();
          lastState = deviceKey = "";
          input.read();
        }
        function labels() {
          for (const n of controls.querySelectorAll("[data-pad-label]")) set(n, tr(n.dataset.padLabel));
          for (const k in ranges) rangePaint(k);
          if (state) refresh2(state, true);
        }
        for (const b of methodsUI) b.onclick = () => {
          cfg.mode = b.value;
          cfg.device = "";
          change();
        };
        device.onchange = () => {
          cfg.mode = "gamepad";
          cfg.device = device.value;
          change();
          device.blur();
        };
        for (const b of bindUI) b.onclick = () => {
          if (input.capturing === b.value) input.cancel();
          else input.capture(b.value);
          lastState = "";
        };
        get("padReset").onclick = () => {
          Object.assign(cfg, defaults, { mode: cfg.mode, device: cfg.device });
          change();
          labels();
        };
        return { ...input, labels, get active() {
          return input.active;
        }, get capturing() {
          return input.capturing;
        } };
      }, inputState = function() {
        if (window.pioneer.open || driverDesk?.open) return { steer: 0, throttle: 0, brake: 0, handbrake: 0, assist: assisted };
        let a = 0, gas = 0, brake = 0, hand = 0;
        let gp;
        if (desktopPad) {
          const state = desktopPad.read();
          if (state) return state;
        } else try {
          gp = Array.from(navigator.getGamepads?.() || []).find((p) => p && p.connected);
        } catch {
        }
        if (gp) {
          const b = (i) => gp.buttons[i]?.value || 0;
          const press = (i) => b(i) > 0.5 && !gamepadLast[i];
          if (press(9)) pause();
          else if (press(3)) restartGrid();
          else if (mode === "crash" && press(0)) restartGrid();
          else if (press(1)) driverWipe();
          gamepadLast = gp.buttons.map((bt) => bt.value > 0.5);
          const v = gp.axes[0] || 0;
          a = Math.sign(v) * sat((abs(v) - 0.092) / 0.908);
          gas = b(7);
          brake = b(6);
          hand = b(5);
          if (waitForTriggers) {
            if (gas <= 0.05 && brake <= 0.05) waitForTriggers = false;
            else gas = brake = 0;
          }
          if (mode === "ready" && (gas > 0.12 || brake > 0.12)) introGo();
        }
        const key = (a2, b) => +(keys.has(a2) || keys.has(b));
        const k = key("KeyD", "ArrowRight") - key("KeyA", "ArrowLeft");
        const held = key("KeyW", "ArrowUp");
        const axes = touchLayout?.axes;
        if (axes) {
          if (touchLayout.steering) a = axes.Steer;
          gas = max(gas, axes.Throttle);
        }
        if (readyGas && (held || key("KeyS", "ArrowDown") || gas > 0.05 || car.t > 1.55)) readyGas = false;
        return { steer: k || a, digital: !!k || !gp && !touchLayout?.steering, throttle: max(gas, held, readyGas ? 0.88 : 0), brake: max(brake, key("KeyS", "ArrowDown")), handbrake: max(hand, +keys.has("Space")), assist: assisted };
      }, refresh = function() {
        if (!hudRefs) {
          hudRefs = {
            kmh: get("kmh"), gear: get("gear"), elapsed: get("elapsed"),
            metersNode: get("meters")?.firstChild, fill: get("fill"),
            rallyBest: get("rallyBest"), turnIcon: get("turnIcon"),
            noteSpeed: get("noteSpeed"), noteDistance: get("noteDistance"),
            note: get("note"), stateLabel: get("stateLabel"), stateText: get("stateText"),
            ghostDelta: get("ghostDelta")
          };
          hudPrev = {};
        }
        const m = endless ? max(0, car.distance) : driveClamp(car.distance, 0, routeLength), vel = car.speed * 3.6;
        const kmhStr = String(Math.round(vel));
        if (hudPrev.kmh !== kmhStr) { hudPrev.kmh = kmhStr; hudRefs.kmh.textContent = kmhStr; }
        const changingGear = car.shift >= 0 && car.gear > 0;
        const gearPos = car.gear < 0 ? "R" : changingGear ? car.fromGear + " → " + car.nextGear : String(car.gear);
        const isManual = transmissionMode === "manual";
        const gearStr = isManual
          ? gearPos + " · МКПП"
          : car.manualHold ? gearPos + (changingGear ? " · ВРУЧНУЮ" : " · АВТО " + Math.ceil(car.wait) + " С") : gearPos;
        if (hudPrev.gear !== gearStr) { hudPrev.gear = gearStr; hudRefs.gear.textContent = gearStr; }
        const manHold = isManual || !!car.manualHold;
        if (hudPrev.manualHold !== manHold) { hudPrev.manualHold = manHold; hudRefs.gear.classList.toggle("manual", manHold); }
        if (revArc) updateDial();
        const elapsedStr = display(car.t);
        if (hudPrev.elapsed !== elapsedStr) { hudPrev.elapsed = elapsedStr; hudRefs.elapsed.textContent = elapsedStr; }
        const mStr = endless ? formatDistance(m) : Math.floor(m) + " ";
        if (hudPrev.meters !== mStr && hudRefs.metersNode) { hudPrev.meters = mStr; hudRefs.metersNode.nodeValue = mStr; }
        const fillW = (endless ? m % 1e3 / 10 : 100 * m / routeLength).toFixed(2) + "%";
        if (hudPrev.fill !== fillW) { hudPrev.fill = fillW; hudRefs.fill.style.width = fillW; }
        let index, note;
        if (endless) {
          note = rally.note(m);
          index = note[0];
          const rb = practice ? tr("\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430 \xB7 \u0431\u0435\u0437 \u0440\u0435\u043A\u043E\u0440\u0434\u0430") : previousBest ? highWater >= previousBest + 1 ? tr("\u041D\u043E\u0432\u044B\u0439 \u0440\u0435\u043A\u043E\u0440\u0434") : tr("\u0420\u0435\u043A\u043E\u0440\u0434 {0}", formatDistance(previousBest)) : dailyMeta ? ("Ралли дня · " + dailyMeta.day) : tr("\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0440\u0430\u043B\u043B\u0438");
          if (hudPrev.rallyBest !== rb) { hudPrev.rallyBest = rb; hudRefs.rallyBest.textContent = rb; }
        } else {
          index = stages.findIndex((q) => m < q[1] - 4);
          if (index < 0) index = stages.length - 1;
          note = stages[index];
        }
        const [apex, exit, side, speed] = note;
        if (index !== lastNote) {
          hudRefs.turnIcon.setAttribute("d", side === 0 ? "M7 29V4m1 1q5-4 10 0t9 0v12q-4 4-9 0t-10 0Z" : speed > 60 ? "M9 29V24Q9 18 15 13L24 4M14 4H24V14" : "M6 28V18Q6 10 14 10H27M20 3L27 10L20 17");
          hudRefs.turnIcon.style.transformOrigin = "center";
          hudRefs.turnIcon.style.transform = side < 0 ? "scaleX(-1)" : "";
          hudRefs.noteSpeed.textContent = side ? (phoneLayout ? "~ " : "\u2248 ") + unitText(speed, "\u043A\u043C/\u0447") : tr("\u0424\u0438\u043D\u0438\u0448");
          lastNote = index;
        }
        const ndStr = m >= apex - 6 && side ? tr(side > 0 ? "\u0412\u043F\u0440\u0430\u0432\u043E" : "\u0412\u043B\u0435\u0432\u043E") : unitText(Math.ceil(max(0, apex - m)), "\u043C");
        if (hudPrev.noteDist !== ndStr) { hudPrev.noteDist = ndStr; hudRefs.noteDistance.textContent = ndStr; }
        const fastFlag = !!side && vel > speed + 5;
        if (hudPrev.fast !== fastFlag) {
          hudPrev.fast = fastFlag;
          if (phoneLayout) hudRefs.noteSpeed.style.color = fastFlag ? "#ffab70" : "";
          else hudRefs.note.classList.toggle("fast", fastFlag);
        }
        let label = "", text = "";
        if (car.gear < 0) {
          label = "\u0417\u0430\u0434\u043D\u0438\u0439 \u0445\u043E\u0434";
          text = handheld ? "\u0413\u0430\u0437 \xB7 \u0432\u043F\u0435\u0440\u0451\u0434" : "W \xB7 \u0432\u043F\u0435\u0440\u0451\u0434";
        } else if (car.treeNote > 0) {
          label = "\u0423\u0434\u0430\u0440 \u0432 \u0434\u0435\u0440\u0435\u0432\u043E";
          text = handheld ? "\u0422\u043E\u0440\u043C\u043E\u0437 \xB7 \u0437\u0430\u0434\u043D\u0438\u0439 \u0445\u043E\u0434" : "S \xB7 \u0437\u0430\u0434\u043D\u0438\u0439 \u0445\u043E\u0434";
        } else if (car.slide > 0.19) {
          label = "\u0417\u0430\u043D\u043E\u0441";
          text = Math.round(abs(car.beta) * 180 / PI) + "\xB0  \xB7  " + unitText(car.slideRange.toFixed(1), "\u043C");
        } else if (car.hand > 0.2) {
          label = "\u0420\u0443\u0447\u043D\u0438\u043A";
        } else if (vel < 2 && !keys.has("KeyW") && !(touchLayout?.axes.Throttle > 0.05) && car.t > 1.5) {
          text = handheld ? "\u0423\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0439 \u0433\u0430\u0437" : "W \xB7 \u0433\u0430\u0437";
        } else if (practice) {
          label = "\u0422\u0440\u0435\u043D\u0438\u0440\u043E\u0432\u043A\u0430";
        } else if (!assisted) {
          label = "\u0411\u0435\u0437 \u043F\u043E\u043C\u043E\u0449\u0438";
        }
        const sl = tr(label), st = tr(text);
        if (hudPrev.stateLabel !== sl) { hudPrev.stateLabel = sl; hudRefs.stateLabel.textContent = sl; }
        if (hudPrev.stateText !== st) { hudPrev.stateText = st; hudRefs.stateText.textContent = st; }
        // Stage 3: Ghost delta badge & Co-driver voice pace notes
        if (mode === "run" && !atGrid && !car.crashing) {
          coDriver.update(note, index, m, vel);
        }
        if (hudRefs.ghostDelta) {
          const gd = mode === "run" && !atGrid && ghostOn && ghostVisual.hasData ? ghostVisual.delta : null;
          if (gd === null || !Number.isFinite(gd)) {
            if (!hudRefs.ghostDelta.hidden) hudRefs.ghostDelta.hidden = true;
          } else {
            const gText = (gd <= 0 ? "−" : "+") + Math.abs(gd).toFixed(2) + " с";
            if (hudPrev.ghost !== gText) {
              hudPrev.ghost = gText;
              hudRefs.ghostDelta.textContent = gText;
              hudRefs.ghostDelta.className = gd <= 0 ? "ahead" : "behind";
            }
            if (hudRefs.ghostDelta.hidden) hudRefs.ghostDelta.hidden = false;
          }
        }
      }, driveTick = function(input) {
        if (endless) streamAround(car.s);
        const recovering = car.recoverableHit;
        const recycled = tracker.shift();
        const speedBefore = car.speed;
        stepCar(car, input, stepSize);
        if (mode === "run" && !car.crashing) {
          const deltaM = Math.abs(0.5 * (speedBefore + car.speed) * stepSize);
          if (Number.isFinite(deltaM) && deltaM > 0) {
            lifetimeMeters += deltaM;
            odoDirty = true;
            if (lifetimeMeters - odoLastSaved > 80) saveOdo();
          }
        }
        updSnow.step(car);
        updateCar.step(car, stepSize);
        advanceGlass(car, stepSize);
        roadside.step(car, stepSize);
        ensureChevrons?.step?.(car, stepSize);
        put(recycled, car);
        if (recovering && !car.crashing) {
          userYaw = lookUp = userRoll = 0;
          nextRear = null;
          for (const sample of tracker) put(sample, car);
          tracker.push(recycled);
          return;
        }
        const prevKmh = tracker[2].lensKmh;
        recycled.lensKmh = driveClamp(recycled.lensKmh, prevKmh - 65 * stepSize, prevKmh + 65 * stepSize);
        tracker.push(recycled);
      }, stepSimulation = function(input) {
        const struck = car.crashing, opening = car.wakeAge < 1.32;
        if (mode === "run" && gearRequest) { input = { ...input, manualGear: gearRequest }; gearRequest = 0; }
        if (mode === "run") movie.step(input);
        driveTick(input);
        if (!endless && mode === "run" && !practice) rankedRun?.checkpoint(car.distance, car.t, input);
        if (endless && mode === "run" && !practice) {
          highWater = max(highWater, car.distance);
          saveDistance();
        }
        if (car.crashing && !struck) {
          get("hud").hidden = true;
          get("toast").hidden = true;
          drag = null;
          if (car.recoverableHit) {
            readyGas = false;
            closeDriveHints();
          }
          document.body.classList.add("impact");
        }
        if (opening && car.wakeAge >= 1.32) {
          document.body.classList.remove("impact");
          get("hud").hidden = mode !== "run";
          readyGas = false;
          lastNote = -1;
          if (mode === "run" && showHUD) refresh();
        }
        if (mode === "run" && car.crashing && !struck && !car.recoverableHit) {
          crash();
          return;
        }
        if (!endless && car.distance >= routeLength && !car.crashing) finish();
      }, rearDue = function(now) {
        const hits = poleImpacts.fallen + roadside.motion.fallen + (ensureChevrons?.motion.fallen ?? 0);
        const first = nextRear === null || hits !== previousHits;
        if (!first && now + (lightPhone ? 2.5 : 0.1) < nextRear) return false;
        previousHits = hits;
        nextRear = (first || now >= nextRear + rearPeriod ? now : nextRear) + rearPeriod;
        return true;
      }, draw = function(f, now = null, exporting = false) {
        interpolate(current, tracker[2], tracker[3], f);
        interpolate(older, tracker[0], tracker[1], f);
        const full = exporting || mode === "mirrors";
        const rear = full ? "full" : now === null || rearDue(now) ? "lite" : null;
        drawDrive(current, older, rear, exporting);
        poleImpacts.presented();
        if (enteringRace && !exporting && mode === "run") {
          enteringRace = false;
          audioDrive.enterRace();
          showPioneerHint();
        }
      }, animate = function(now) {
        if (lifetime.signal.aborted) return;
        if (contextLost || movie.blocked || photoMode?.open) {
          clockLast = now;
          if (photoMode?.open && dirty) {
            drawPhotoFrame();
            dirty = false;
          }
          requestAnimationFrame(animate);
          return;
        }
        const rawMs = now - clockLast;
        const elapsed = driveClamp(rawMs * 1e-3, 0, 0.083);
        clockLast = now;
        const input = inputState();
        if (!drag && abs(userYaw) + abs(lookUp) > 1e-4 && mode !== "pause" && !tuning(mode) && mode !== "crash") {
          userYaw *= exp(-5.2 * elapsed);
          lookUp *= exp(-5.2 * elapsed);
          dirty = true;
        }
        if (mode === "run") {
          if (!atGrid && !car.crashing) {
            drs.tick(rawMs, !exportingMovie && !document.hidden, frameLimit || 60, {
              cabinAA: cockpit.samples,
              compactShadows: detail.compactShadows
            });
            ghostRecorder.sample(car);
            ghostVisual.update(car, ghostOn && !practice);
          }
          haptics.update(car, activeGamepad(), now);
          if (atGrid) {
            if (input.throttle <= 0.05 && input.brake <= 0.05) {
              if (dirty) {
                draw(1);
                if (showHUD) refresh();
                dirty = false;
              }
              audioDrive.sync();
              carry = 0;
              requestAnimationFrame(animate);
              return;
            }
            if (!practice && !exportingMovie) rankedRun = onlineBoard.start(endless ? "rally" : "sprint");
            atGrid = false;
            waitForTriggers = false;
            frameDeadline = null;
            frameStats.previous = null;
          }
          const paint = presentDue(now);
          if (paint) trackFrames(now);
          carry += elapsed;
          while (carry >= stepSize && mode === "run") {
            carry -= stepSize;
            stepSimulation(input);
          }
          audioDrive.sync();
          if (paint || mode !== "run") {
            draw(mode === "run" ? sat(carry / stepSize) : 1, now);
            if (showHUD && !car.crashing) refresh();
            dirty = false;
          }
        } else if (mode === "crash") {
          carry += elapsed;
          if (carry >= 1 / 30 || dirty) {
            while (carry >= stepSize) {
              carry -= stepSize;
              stepSimulation(input);
            }
            draw(sat(carry / stepSize));
            dirty = false;
          }
        } else if (mode === "ready" || returnMode === "ready" && (mode === "pause" || mode === "audio")) {
          if (mode === "ready" && (input.steer || input.handbrake || abs(car.angle) > 1e-4 || abs(car.steerInput) > 1e-4 || car.hand > 1e-4 || car.hbPhase > 0 || car.gripMotion > 1e-3)) {
            carry += elapsed;
            while (carry >= stepSize) {
              carry -= stepSize;
              const old = tracker.shift();
              stepCar(car, { ...input, throttle: 0, brake: 0 }, stepSize);
              car.t = 0;
              put(old, car);
              tracker.push(old);
            }
            dirty = true;
          }
          if (mode === "ready" || dirty) titleFrame(now);
        } else if (dirty) {
          draw(1);
          dirty = false;
        }
        if (mode === "audio") audioDrive.sync();
        requestAnimationFrame(animate);
      }, takeSettings = function() {
        return {
          inscription: lastLantern ? { name: driverBook.name, language: langCode() } : null,
          camera: { ...driverCamera },
          speed: { ...speedLens },
          mirrors: { ...mirrorSettings },
          optics: bypass ? [0, 0, 0] : lensInputs.map((x) => +x.value),
          audio: audioDrive.preset()
        };
      }, setView = function(p) {
        Object.assign(driverCamera, p.camera);
        Object.assign(speedLens, p.speed);
        updateCar.setMirrors(p.mirrors.height, p.mirrors.size);
        applyLens(p.optics);
      }, takeSnapshot = function() {
        const saved = structuredClone({ car, tracker, userYaw, lookUp, userRoll });
        const resetParts = [glassSolver.checkpoint(), updSnow.checkpoint(), updateCar.checkpoint(), roadside.checkpoint(), poleImpacts.checkpoint()];
        if (ensureChevrons?.checkpoint) resetParts.push(ensureChevrons.checkpoint());
        if (lastLantern) resetParts.push(updateLanternWords.checkpoint());
        return () => {
          const copy = structuredClone(saved);
          car = copy.car;
          streamAround(car.s);
          tracker.splice(0, tracker.length, ...copy.tracker);
          userYaw = copy.userYaw;
          lookUp = copy.lookUp;
          userRoll = copy.userRoll;
          for (const restore of resetParts) restore();
        };
      }, primeDrive = function() {
        const target = renderer.getRenderTarget();
        const preview = {}, prior = {}, samples = [];
        put(preview, car);
        put(prior, car);
        try {
          renderer.setRenderTarget(landscape);
          renderer.compile(world, wc);
          if (lastLantern) {
            selectLanternCurve(true);
            try {
              renderer.compile(world, wc);
            } finally {
              selectLanternCurve(false);
            }
          }
          renderer.setRenderTarget(cockpit);
          renderer.compile(room, cam);
          for (const mesh of [roadside.mesh, ensureChevrons?.mesh]) {
            if (!mesh) continue;
            const sample = new T.InstancedMesh(mesh.geometry, mesh.material, 1);
            sample.setMatrixAt(0, new T.Matrix4().makeTranslation(car.x, car.roadY, 6 - car.s));
            sample.frustumCulled = false;
            samples.push(sample);
            world.add(sample);
          }
          const water = u.bladeWater.value;
          water.needsUpdate = true;
          renderer.initTexture(water);
          water.addUpdateRange(0, water.image.width * 4);
          water.needsUpdate = true;
          renderer.initTexture(water);
          preview.angle = 0.47;
          preview.t = 0.34;
          preview.prime = true;
          wipeNow(0);
          drawDrive(preview, prior);
        } finally {
          for (const sample of samples) {
            world.remove(sample);
            sample.dispose();
          }
          renderer.setRenderTarget(target);
          resetGlass();
          updateCar.reset();
        }
      }, presentDue = function(now) {
        if (!frameLimit) return true;
        const gap = 1e3 / frameLimit;
        if (frameDeadline != null && now + 0.7 < frameDeadline) return false;
        frameDeadline = (frameDeadline == null || now >= frameDeadline + gap ? now : frameDeadline) + gap;
        return true;
      }, titleFrame = function(now) {
        if (document.hidden) return;
        if (lastShot !== null && now - lastShot < 1e3 / (phoneLayout ? 18 : 30) - 0.6 && !dirty) return;
        const dt = lastShot == null ? 0 : driveClamp((now - lastShot) / 1e3, 0, 0.08);
        lastShot = now;
        shotClock += dt;
        if (!shotLens) shotLens = createMenuGlass(T, renderer, canvas);
        if (!shotCar) shotCar = newCar(18);
        const st = shotCar;
        const phase = shotClock % 90, dist = 18 + phase * 22.2;
        st.distance = dist;
        st.s = roadStation(dist);
        streamAround(st.s);
        st.x = roadX(st.s);
        st.body = Math.atan(roadSlope(st.s));
        st.u = st.speed = 22.2;
        st.rpm = 3290;
        st.gear = 3;
        st.titleShot = { x: 0.17, y: 1.021, z: -0.627, pitch: 0.257, yaw: -0.52, roll: -0.045, focal: 14 };
        if (!shotReady) waterClock = 0;
        const waterTarget = shotReady ? waterClock + dt : 1.25;
        while (waterClock < waterTarget - 1e-7) {
          const h2 = Math.min(stepSize, waterTarget - waterClock);
          st.t = waterClock += h2;
          advanceGlass(st, h2);
        }
        st.t = waterClock;
        roadAttitude(st);
        const pose = { ...driverCamera };
        try {
          Object.assign(driverCamera, { focal: st.titleShot.focal, x: 0, y: 0, forward: 0, pitch: 0 });
          drawDrive(st, st, "lite", false);
          shotLens(shotClock, 1);
        } finally {
          Object.assign(driverCamera, pose);
        }
        if (phase < 1.2 || phase > 88.8 || canvas.style.opacity) {
          const a = shotClock < 1.2 ? 1 : Math.min(1, phase / 1.2, (90 - phase) / 1.2);
          canvas.style.opacity = a < 1 ? String(a) : "";
        }
        shotReady = true;
        dirty = false;
      }, leaveTitle = function() {
        if (!shotReady) return;
        canvas.style.opacity = "";
        streamAround(car.s);
        updateCar.reset();
        updSnow.reset();
        resetGlass();
        shotReady = false;
        lastShot = null;
        nextRear = null;
        dirty = true;
      }, disposeDrive = function() {
        window.isReady = false;
        lifetime.abort();
        clearTimeout(renderTimer);
        clearTimeout(toastTimer);
        coDriver.dispose();
        photoMode?.dispose();
        ghostVisual?.dispose();
        audioDrive.dispose();
        movie.dispose();
        for (const rt of routeTargets) rt?.dispose?.();
        routeTargets.length = 0;
        saveOdo();
        cabinStyleCtrl?.dispose?.();
        updateCar?.dispose?.();
        kareliaWorld?.dispose?.();
        disposeObjectTree(world);
        disposeObjectTree(room);
        disposeObjectTree(fx);
        document.body.classList.remove("north", "home", "titleScene", "marathon", "drive", "clean", "impact", "photoActive");
        for (const el of [...document.body.children]) {
          if (el.localName !== "script" && el.id !== "pioneer-player" && el.id !== "contextLostBanner") el.remove();
        }
        document.body.prepend(...initialDOM.map((el) => el.cloneNode(true)));
      }, startRoute = function(wantEndless, overrideHash = null, forceRemount = false, reopenPause = false) {
        if (movie.blocked) return;
        if (!forceRemount && !overrideHash && mode === "ready" && endless === wantEndless && !dailyMeta) {
          introGo();
          readyGas = false;
          return;
        }
        const fragment2 = overrideHash || (wantEndless ? "#rally=" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0").toUpperCase() : "#sprint");
        const arm = get("movie")?.getAttribute("aria-pressed") === "true";
        try {
          history.replaceState(null, "", fragment2);
        } catch {
          location.hash = fragment2;
        }
        const next = { fragment: fragment2, record: arm, hud: showHUD, reopenPause };
        disposeDrive();
        try {
          mountDrive(next);
        } catch (error2) {
          console.error("Course change", error2);
          location.reload();
        }
      }, desktopSize = function(apply) {
        const actual = phoneLayout ? { width: phonePixels(desktopPercent), height: phonePixels(desktopPercent) * 9 / 16 } : desktopRenderSize(desktopPercent);
        if (phoneLayout && lightPhone && actual.width === 1216 && !visibleFrame.x)
          actual.height = Math.round(actual.height * (1 - visibleFrame.y - visibleFrame.top));
        get("renderPx").textContent = actual.width + " \xD7 " + actual.height;
        get("renderPercent").textContent = desktopPercent + "%";
        get("renderScale").value = desktopPercent;
        get("renderScale").style.setProperty("--level", (desktopPercent - 50) * 2 + "%");
        if (apply && !exportingMovie) {
          clearTimeout(renderTimer);
          if (phoneLayout) sizeDrive(actual.width);
          else resizeDesktopRender(desktopPercent);
          nextRear = null;
          dirty = true;
        }
      }, selectLimit = function(n) {
        frameLimit = [30, 60].includes(n) ? n : 0;
        frameDeadline = null;
        for (const el of document.querySelectorAll("#fpsLimits button")) el.setAttribute("aria-pressed", String(+el.value === frameLimit));
      }, hideQualityTip = function() {
        if (!qualityTip) return;
        qualityTip.remove();
        qualityTip = null;
        opts.removeAttribute("aria-describedby");
      }, writeQualityTip = function() {
        if (qualityTip) setTwoLines(qualityTip.querySelector("span"), "\u0415\u0441\u043B\u0438 \u0438\u0433\u0440\u0430 \u0442\u043E\u0440\u043C\u043E\u0437\u0438\u0442, \u0443\u043C\u0435\u043D\u044C\u0448\u0438\u0442\u0435 \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445|\u043C\u0430\u0441\u0448\u0442\u0430\u0431 \u0440\u0435\u043D\u0434\u0435\u0440\u0430 \u0438 \u0443\u0440\u043E\u0432\u0435\u043D\u044C \u0441\u0433\u043B\u0430\u0436\u0438\u0432\u0430\u043D\u0438\u044F.");
      }, offerQualityTip = function() {
        if (launch || phoneLayout || mode !== "ready" || opts.matches(":hover,:focus-visible")) return;
        const hint = qualityTip = document.createElement("button");
        hint.type = "button";
        hint.id = "qualityHint";
        hint.tabIndex = -1;
        hint.innerHTML = '<i aria-hidden="true"></i><span></span>';
        writeQualityTip();
        opts.setAttribute("aria-describedby", hint.id);
        hint.onclick = () => opts.click();
        hint.onanimationend = (e) => {
          if (e.target === hint) hideQualityTip();
        };
        opts.addEventListener("pointerenter", hideQualityTip, { signal: lifetime.signal, once: true });
        opts.addEventListener("focus", hideQualityTip, { signal: lifetime.signal, once: true });
        get("actions").append(hint);
      }, syncDesktopMenu = function(m) {
        languagePicker?.move(m);
        if (m !== "ready") hideQualityTip();
        const home = m === "ready", startView = home || returnMode === "ready" && (m === "pause" || m === "audio");
        if (!startView) leaveTitle();
        if (m !== "run") closeDriveHints();
        frameDeadline = null;
        document.body.classList.toggle("home", home);
        document.body.classList.toggle("titleScene", startView);
        opts.querySelector("span").textContent = tr(m === "run" ? "\u041F\u0430\u0443\u0437\u0430" : "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438");
        opts.setAttribute("aria-label", opts.querySelector("span").textContent);
        opts.title = home ? "" : opts.querySelector("span").textContent + " \xB7 Esc";
        desktopPad?.cancel();
        get("keySheet").hidden = true;
        get("pauseMain").hidden = false;
        if (m === "pause") {
          const atLaunch = returnMode === "ready";
          get("menuTitle").textContent = tr(returnMode === "run" ? "\u041F\u0430\u0443\u0437\u0430" : "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438");
          get("resume").textContent = tr(returnMode === "run" ? "\u041F\u0440\u043E\u0434\u043E\u043B\u0436\u0438\u0442\u044C" : "\u041D\u0430\u0437\u0430\u0434");
          get("repeat").hidden = atLaunch;
          if (phoneLayout) get("resetRun").hidden = atLaunch || returnMode === "done";
          get("movieTools").hidden = atLaunch;
          get("pause").querySelector(".menu").scrollTop = 0;
          desktopSize(false);
        }
      }, applyCabinAA = function(value, save = false) {
        const samples = [0, 2, 4].includes(value) && value <= renderer.capabilities.maxSamples ? value : 0;
        if (cockpit.samples !== samples) {
          cockpit.dispose();
          cockpit.samples = samples;
          nextRear = null;
          dirty = true;
        }
        for (const b of get("cabinAA").children) b.setAttribute("aria-pressed", String(+b.value === samples));
        if (save) writePref("cabinAA", samples);
      }, hidePioneerHint = function() {
        clearTimeout(tipTimer);
        if (radioTip) {
          radioTip.remove();
          radioTip = null;
        }
      }, showPioneerHint = function() {
        hidePioneerHint();
        if (!showHUD || mode !== "run") return;
        const tip = radioTip = document.createElement("div"), lang = langCode(), words = radioHelp[lang] || radioHelp.en;
        tip.id = "pioneerHint";
        tip.dir = lang === "ar" ? "rtl" : "ltr";
        const mark2 = document.createElement("strong");
        mark2.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" aria-hidden="true"><path d="M2 7v3m4-7v10m4-8v6m4-4v2"/></svg>';
        tip.append(mark2);
        if (phoneLayout) {
          tip.className = "pioneerTouch";
          tip.append(document.createTextNode(words[5]));
        } else {
          mark2.append("Pioneer");
          const strip = document.createElement("div");
          for (const [i, key] of (lang === "ru" ? ["O / \u0429", "K / \u041B", "[ ]", "I / \u0428", "M / \u042C"] : ["O", "K", "[ ]", "I", "M"]).entries()) {
            const row = document.createElement("span"), cap = document.createElement("kbd");
            cap.dir = "ltr";
            cap.textContent = key;
            row.append(cap, document.createTextNode(words[i]));
            strip.append(row);
          }
          tip.append(strip);
        }
        get("hud").append(tip);
        tipTimer = setTimeout(hidePioneerHint, 5e3);
      }, renderRallyInvite = function() {
        if (!musicHint || introVariant < 0) return;
        const lines = tr(rallyInvites[introVariant]).split("|").map((text) => {
          const line = document.createElement("span");
          line.className = "shareLine";
          line.textContent = text;
          return line;
        });
        musicHint.replaceChildren(...lines);
      }, closeDriveHints = function() {
        hidePioneerHint();
        if (hudHint) hudHint.hidden = true;
        if (musicHint) musicHint.hidden = true;
      }, dressInstruments = function() {
        const emblem = get(endless ? "chooseRally" : "chooseSprint").querySelector("svg").cloneNode(true);
        emblem.id = "routeMark";
        get("distance").querySelector(".row").prepend(emblem);
        get("distance").setAttribute("aria-label", endless ? "\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0440\u0430\u043B\u043B\u0438" : "\u0421\u043F\u0440\u0438\u043D\u0442");
        const dial = get("gear").parentElement;
        dial.id = "gearDial";
        get("speedo").append(dial.querySelector("small"));
        dial.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 48 48" aria-hidden="true">
   <path d="M10 40 A21.26 21.26 0 1 1 38 40"/>
   <path id="revArc" d="M10 40 A21.26 21.26 0 1 1 38 40" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
 </svg>`);
        revArc = get("revArc");
        get("hud").insertAdjacentHTML("beforeend", '<div id="hudHint" hidden><kbd>H</kbd> \u0423\u0431\u0440\u0430\u0442\u044C \u0438\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441</div>');
        if (endless) {
          musicHint = document.createElement("div");
          musicHint.id = "musicHint";
          musicHint.hidden = true;
          musicHint.onanimationend = () => {
            musicHint.hidden = true;
          };
          get("hud").append(musicHint);
        }
        hudHint = get("hudHint");
        hudHint.onanimationend = () => {
          hudHint.hidden = true;
        };
        get("hidehud").setAttribute("aria-keyshortcuts", "H");
      }, updateDial = function() {
        const fraction = Math.round(Math.min(1, Math.max(0, car.rpm / 6750)) * 100);
        if (fraction === revStep) return;
        revStep = fraction;
        revArc.setAttribute("stroke-dashoffset", 100 - fraction);
      }, setupDesktop = function() {
        document.body.classList.add("north");
        get("hidehud").setAttribute("aria-pressed", String(showHUD));
        const menu = get("pause").querySelector(".menu");
        const old = document.createElement("div");
        old.hidden = true;
        old.append(...menu.childNodes);
        document.body.append(old);
        const title = get("intro").querySelector("h1"), choice = get("chooseMode");
        title.textContent = "\u221234\xB0";
        const symbol = (path) => `<svg viewBox="0 0 96 54" aria-hidden="true"><path d="${path}"/></svg>`;
        get("chooseRally").innerHTML = symbol("M48 27C38.2 14.6 32 7 22.4 7a20 20 0 1 0 0 40C32 47 38.2 39.4 48 27S64 7 73.6 7a20 20 0 1 1 0 40C64 47 57.8 39.4 48 27Z") + "<span>\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0440\u0430\u043B\u043B\u0438</span>";
        get("chooseSprint").innerHTML = symbol("M22 7 42 27 22 47 M42 7 62 27 42 47 M62 7 82 27 62 47") + "<span>\u0421\u043F\u0440\u0438\u043D\u0442</span>";
        dressInstruments();
        for (const b of choice.children) b.removeAttribute("aria-pressed");
        old.append(...get("intro").childNodes);
        get("intro").append(title, choice);
        get("intro").after(get("actions"));
        menu.innerHTML = `<div id="pauseMain">
  <header class="menuHead"><div id="menuHeading"></div><button id="leavePanel" class="dismiss" aria-label="\u0417\u0430\u043A\u0440\u044B\u0442\u044C" title="\u0417\u0430\u043A\u0440\u044B\u0442\u044C \xB7 Esc"><svg viewBox="0 0 24 24"><path d="m5 5 14 14m0-14L5 19"/></svg></button></header>
  <div id="quality">
   <div class="scaleHead"><label for="renderScale">\u041C\u0430\u0441\u0448\u0442\u0430\u0431 \u0440\u0435\u043D\u0434\u0435\u0440\u0430</label><span id="renderPx"></span><output id="renderPercent" for="renderScale"></output></div>
   <input id="renderScale" type="range" min="50" max="100" step="1" value="${desktopPercent}" aria-describedby="renderPx">
   <div class="limitRow"><span id="fpsLabel">\u041B\u0438\u043C\u0438\u0442 FPS</span><div role="group" id="fpsLimits" aria-labelledby="fpsLabel">
    <button value="30">30</button><button value="60">60</button><button value="0">\u0411\u0435\u0437 \u043B\u0438\u043C\u0438\u0442\u0430</button>
   </div></div>
   <div class="limitRow"><span id="aaLabel">\u0421\u0433\u043B\u0430\u0436\u0438\u0432\u0430\u043D\u0438\u0435 \u0441\u0430\u043B\u043E\u043D\u0430</span><div role="group" id="cabinAA" aria-labelledby="aaLabel">
    <button value="0">\u0412\u044B\u043A\u043B.</button><button value="2">2\xD7</button><button value="4">4\xD7</button>
   </div></div>
  </div>
  <nav id="preferences" aria-label="\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0437\u0430\u0435\u0437\u0434\u0430"><button id="openControls" aria-controls="keySheet">\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435</button></nav>
  <div id="viewOptions"><button id="enterScreen">\u041D\u0430 \u0432\u0435\u0441\u044C \u044D\u043A\u0440\u0430\u043D</button></div>
  <div id="runActions"></div>
 </div>
 <div id="keySheet" hidden><header class="menuHead"><h2>\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435</h2><button class="dismiss" id="backControls" aria-label="\u041D\u0430\u0437\u0430\u0434" title="\u041D\u0430\u0437\u0430\u0434 \xB7 Esc"><svg viewBox="0 0 24 24"><path d="m5 5 14 14m0-14L5 19"/></svg></button></header><dl></dl></div>`;
        get("menuHeading").append(get("menuTitle"));
        get("runActions").append(get("resume"), get("repeat"));
        get("repeat").textContent = "\u041C\u0435\u043D\u044E";
        get("repeat").title = "\u0412\u0435\u0440\u043D\u0443\u0442\u044C\u0441\u044F \u043A \u0432\u044B\u0431\u043E\u0440\u0443 \u0437\u0430\u0435\u0437\u0434\u0430";
        get("viewOptions").prepend(get("hidehud"));
        get("viewOptions").after(get("movieTools"));
        const icons = ["M2 5h20v14H2zM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M8 15h8", "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4", "M3 7h3l2-3h8l2 3h3v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0"];
        for (const [i, id] of ["openControls", "openAudio", "openSeat"].entries()) {
          const b = get(id);
          const name = ["\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435", "\u0417\u0432\u0443\u043A", "\u041F\u043E\u0441\u0430\u0434\u043A\u0430 \u0438 \u043E\u0431\u044A\u0435\u043A\u0442\u0438\u0432"][i];
          b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[i]}"/></svg><span>${name}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;
          get("preferences").append(b);
        }
        for (const [name, keys2] of [["\u0413\u0430\u0437 \u0438 \u0442\u043E\u0440\u043C\u043E\u0437", "W   S   /   \u2191   \u2193"], ["\u0420\u0443\u043B\u044C", "A   D   /   \u2190   \u2192"], ["\u0420\u0443\u0447\u043D\u0438\u043A", "\u041F\u0440\u043E\u0431\u0435\u043B"], ["\u041E\u0431\u0437\u043E\u0440", "\u041F\u043E\u0442\u044F\u043D\u0443\u0442\u044C \u043C\u044B\u0448\u044C\u044E"], ["\u0414\u0432\u043E\u0440\u043D\u0438\u043A\u0438", "E"], ["\u0417\u0430\u043F\u0438\u0441\u044C \u0437\u0430\u0435\u0437\u0434\u0430", "V"], ["\u0417\u0432\u0443\u043A", "M"], ["\u0418\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441", "H"], ["\u041D\u0430 \u0432\u0435\u0441\u044C \u044D\u043A\u0440\u0430\u043D", "F"], ["\u041F\u0430\u0443\u0437\u0430", "Esc   /   P"], ["\u041D\u0430 \u0441\u0442\u0430\u0440\u0442", "R"]]) {
          const label = document.createElement("dt"), value = document.createElement("dd");
          label.textContent = name;
          value.textContent = keys2;
          get("keySheet").querySelector("dl").append(label, value);
        }
        const controls = (show) => {
          if (!show) desktopPad?.cancel();
          get("keySheet").hidden = !show;
          get("pauseMain").hidden = show;
          menu.scrollTop = 0;
          get(show ? "backControls" : "openControls").focus({ preventScroll: true });
        };
        click("openControls", () => controls(true));
        click("backControls", () => controls(false));
        click("leavePanel", pause);
        click("enterScreen", screenSize);
        const topFull = get("full"), caption = document.createElement("span");
        topFull.append(caption);
        const fullscreen = () => {
          const expanded = document.documentElement.hasAttribute("data-native-fullscreen") || !!(document.fullscreenElement || document.webkitFullscreenElement);
          const needGuide = handheld && !expanded && !fullscreenAPI();
          const name = tr(expanded ? "\u0412\u044B\u0439\u0442\u0438 \u0438\u0437 \u043F\u043E\u043B\u043D\u043E\u0433\u043E \u044D\u043A\u0440\u0430\u043D\u0430" : "\u041D\u0430 \u0432\u0435\u0441\u044C \u044D\u043A\u0440\u0430\u043D");
          topFull.hidden = get("enterScreen").hidden = appMode();
          get("enterScreen").textContent = expanded ? tr("\u0412 \u043E\u043A\u043D\u0435") : name;
          caption.textContent = expanded ? tr("\u0412 \u043E\u043A\u043D\u043E") : name;
          topFull.title = phoneLayout ? name : name + " \xB7 L";
          topFull.setAttribute("aria-label", name);
          for (const button of [topFull, get("enterScreen")]) {
            if (needGuide) {
              button.setAttribute("aria-haspopup", "dialog");
              button.setAttribute("aria-controls", "screenHelp");
              button.removeAttribute("aria-pressed");
            } else {
              button.removeAttribute("aria-haspopup");
              button.removeAttribute("aria-controls");
              button.setAttribute("aria-pressed", String(expanded));
            }
          }
          topFull.querySelector("path").setAttribute("d", expanded ? "M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5" : "M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5");
        };
        fullscreen();
        watchWindow("gamefullscreenchange", fullscreen);
        watchWindow("pageshow", fullscreen);
        watchDocument("fullscreenchange", fullscreen);
        watchDocument("webkitfullscreenchange", fullscreen);
        const gl = renderer.getContext();
        const counts = (fmt) => Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, fmt, gl.SAMPLES) || []);
        const color = counts(gl.RGBA16F), depth = counts(gl.DEPTH_COMPONENT24);
        const maxAA = Math.min(renderer.capabilities.maxSamples, Math.max(0, ...color), Math.max(0, ...depth));
        for (const b of get("cabinAA").children) {
          if (+b.value > maxAA) {
            b.disabled = true;
            b.title = "\u041D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E \u043D\u0430 \u044D\u0442\u043E\u0439 \u0432\u0438\u0434\u0435\u043E\u043A\u0430\u0440\u0442\u0435";
          }
          b.onclick = () => applyCabinAA(+b.value, true);
        }
        const preferred = +readPref("cabinAA", 0);
        applyCabinAA(preferred <= maxAA ? preferred : maxAA >= 2 ? 2 : 0);
        selectLimit(+readPref("limit", 0));
        for (const b of get("fpsLimits").children) b.onclick = () => {
          selectLimit(+b.value);
          writePref("limit", frameLimit);
        };
        const scale = get("renderScale");
        scale.oninput = () => {
          desktopPercent = +scale.value;
          desktopSize(false);
          clearTimeout(renderTimer);
          renderTimer = setTimeout(() => desktopSize(true), 130);
        };
        scale.onchange = () => {
          writePref("percent", desktopPercent);
          desktopSize(true);
        };
        if (phoneLayout) {
          const wipe = get("wipe");
          wipe.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 7Q12 2 22 7l-3.5 10Q12 15 5.5 17ZM12 20l5-11"/></svg>';
          get("actions").prepend(wipe);
          const reset = document.createElement("button");
          reset.id = "resetRun";
          reset.textContent = "\u041D\u0430 \u0441\u0442\u0430\u0440\u0442";
          get("runActions").insertBefore(reset, get("repeat"));
          reset.onclick = restartGrid;
          const page = get("keySheet");
          page.querySelector("h2").textContent = "\u0421\u0435\u043D\u0441\u043E\u0440\u043D\u043E\u0435 \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435";
          page.querySelector("dl").replaceChildren();
          for (const [name, note] of [["\u0420\u0443\u043B\u044C", "\u041A\u043D\u043E\u043F\u043A\u0438 \u0441\u043E \u0441\u0442\u0440\u0435\u043B\u043A\u0430\u043C\u0438"], ["\u0413\u0430\u0437 \u0438 \u0442\u043E\u0440\u043C\u043E\u0437", "\u041A\u043D\u043E\u043F\u043A\u0438 \u043F\u0435\u0434\u0430\u043B\u0435\u0439"], ["\u0422\u043E\u0440\u043C\u043E\u0437", "\u0423\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0439 \u0434\u043B\u044F \u0437\u0430\u0434\u043D\u0435\u0433\u043E \u0445\u043E\u0434\u0430"], ["\u041E\u0431\u0437\u043E\u0440", "\u0412\u0435\u0434\u0438 \u043F\u0430\u043B\u044C\u0446\u0435\u043C \u043F\u043E \u0441\u0442\u0435\u043A\u043B\u0443"], ["\u0414\u0432\u043E\u0440\u043D\u0438\u043A\u0438", "\u041D\u0430\u0436\u043C\u0438 \u043D\u0430 \u0437\u043D\u0430\u0447\u043E\u043A \u0449\u0451\u0442\u043E\u043A"]]) {
            const dt = document.createElement("dt"), dd = document.createElement("dd");
            dt.textContent = name;
            dd.textContent = note;
            page.querySelector("dl").append(dt, dd);
          }
          const assist = get("assist");
          assist.textContent = "\u041F\u043E\u043C\u043E\u0449\u044C \u0432 \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0438";
          page.append(assist);
          get("openControls").querySelector("svg").innerHTML = '<path d="M7 2h10v20H7ZM11 19h2"/>';
          for (const [key, icon] of [["KeyW", "M7 16l5-6 5 6M7 10l5-6 5 6"], ["KeyS", "M7 8l5 6 5-6M6 18h12"], ["Space", "M7 5c-5 3-5 11 0 14M17 5c5 3 5 11 0 14M10 16V8h2.5a2.5 2.5 0 0 1 0 5H10"]]) {
            const b = document.querySelector("#touch [data-key=" + key + "]");
            b.setAttribute("aria-label", b.textContent);
            b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icon + '"/></svg><span>' + b.textContent + "</span>";
          }
        }
        if (phoneLayout) touchLayout = makeTouchLayout();
        const bindLabels = bindDrivingText();
        if (!phoneLayout) desktopPad = makeDesktopPad();
        driverDesk = buildDriverMenu({
          get,
          baseKey: recordKey,
          formatDistance,
          display,
          openPage() {
            clearKeys();
            hideQualityTip();
            drag = null;
          },
          closePage(first) {
            clearKeys();
            personal();
            waitForTriggers = true;
            if (first) offerQualityTip();
          }
        });
        function translateMenu() {
          bindLabels();
          driverDesk.labels();
          if (phoneLayout) {
            get("wipe").setAttribute("aria-label", tr("\u0412\u0437\u043C\u0430\u0445 \u0449\u0451\u0442\u043E\u043A"));
            get("wipe").title = tr("\u0412\u0437\u043C\u0430\u0445 \u0449\u0451\u0442\u043E\u043A");
          }
          touchLayout?.labels();
          desktopPad?.labels();
          renderRallyInvite();
          writeQualityTip();
          if (!endless) get("meters").querySelector("span").textContent = "/ " + unitText(routeLength, "\u043C");
          get("moviePanel").querySelector(".tag").textContent = "MP4   /   1920 \xD7 1080   /   " + tr("30 \u043A\u0430\u0434\u0440\u043E\u0432/\u0441");
          get("moviePause").title = "MP4 \xB7 Full HD \xB7 " + tr("30 \u043A\u0430\u0434\u0440\u043E\u0432/\u0441") + " \xB7 " + tr("\u0421\u0442\u0435\u0440\u0435\u043E");
          for (const renderRange of repaintRanges) renderRange();
          showSpeedFields();
          audioDrive.labels();
          movie.modeChanged();
          fullscreen();
          if (!car) return;
          const hadKeys = mode === "pause" && !get("keySheet").hidden;
          syncDesktopMenu(mode);
          if (hadKeys) controls(true);
          if (mode === "pause") {
            showFrames();
            lastNote = -1;
            if (returnMode === "run") refresh();
            if (returnMode === "crash") paintCrash();
            if (returnMode === "done") paintFinish();
          }
          dirty = true;
        }
        translateMenu();
        languagePicker = languageMenu(lifetime.signal, translateMenu);
        watchWindow("resize", () => {
          desktopSize(false);
          clearTimeout(renderTimer);
          renderTimer = setTimeout(() => desktopSize(true), 100);
        });
        desktopSize(true);
      };
      const get = (id) => document.getElementById(id), keys = /* @__PURE__ */ new Set(), canvas = renderer.domElement;
      const graphicsSelect = get("resolution");
      const opts = get("options"), panel = get("lensPanel"), seatPanel = get("seatPanel"), stepSize = 1 / 120;
      const mirrorPanel = get("mirrorPanel");
      const tuning = (m) => m === "audio" || m === "lens" || m === "seat" || m === "mirrors";
      let mode = "ready", returnMode = "ready", car, clockLast = 0, carry = 0, mark = 0, practice = false, assisted = true, showHUD = launch?.hud ?? true;
      const lifetime = new AbortController();
      const watchWindow = (type, fn) => window.addEventListener(type, fn, { signal: lifetime.signal });
      const watchDocument = (type, fn) => document.addEventListener(type, fn, { signal: lifetime.signal });
      let rankedRun = null;
      let atGrid = false, waitForTriggers = false;
      const sprintMode = !endless;
      let bypass = false, gamepadLast = [], drag = null, toastTimer, dirty = true, lastNote = -1, readyGas = false;
      markCabinDirty = () => { dirty = true; };
      if (handheld) {
        const viewport = get("stage");
        const resized = () => {
          updateFrameBounds(viewport);
          syncGraphics();
          dirty = true;
        };
        resized();
        if (window.ResizeObserver) {
          const observer = new ResizeObserver(resized);
          observer.observe(viewport);
          lifetime.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
        }
        watchWindow("resize", resized);
        const vv = window.visualViewport;
        if (vv) {
          const fitKeyboard = () => {
            const style = document.documentElement.style;
            style.setProperty("--phone-visual-height", vv.height + "px");
            style.setProperty("--phone-visual-top", vv.offsetTop + "px");
          };
          fitKeyboard();
          for (const event of ["resize", "scroll"]) vv.addEventListener(event, fitKeyboard, { signal: lifetime.signal });
        }
      }
      let best = null, highWater = 0, previousBest = 0, lastSaved = 0, trainingIndex = 0;
      let frameStats;
      const ensureChevrons = endless && typeof installChevrons === "function" ? installChevrons() : null;
      watchWindow("pagehide", () => saveDistance(true));
      document.body.classList.toggle("marathon", endless);
      get("chooseRally").setAttribute("aria-pressed", String(endless));
      get("chooseSprint").setAttribute("aria-pressed", String(!endless));
      get("copyCode").hidden = get("newRally").hidden = !endless;
      get("rallyBest").hidden = !endless;
      if (endless) {
        get("straightHelp").hidden = get("straightKey").hidden = false;
        get("eventHelp").hidden = get("fastHelp").hidden = false;
        get("pauseMode").textContent = "\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0440\u0430\u043B\u043B\u0438  /  " + rallyCode;
        get("seedLabel").textContent = "\u0422\u0440\u0430\u0441\u0441\u0430 " + rallyCode;
        get("mapCaption").textContent = "\u041F\u0435\u0440\u0432\u044B\u0435 1,5 \u043A\u043C";
        get("gladePractice").title = "J \xB7 \u041A \u043F\u0440\u044F\u043C\u043E\u0439 \u0441 54 \u043A\u043C/\u0447. Shift + J \xB7 \u0420\u0430\u0437\u0433\u043E\u043D \u0441\u043E 110 \u043A\u043C/\u0447";
        get("gladePractice").innerHTML = "<kbd>J</kbd> \u041A \u043F\u0440\u044F\u043C\u043E\u0439";
        get("gladePractice").setAttribute("aria-keyshortcuts", "J Shift+J");
        get("meters").replaceChildren(document.createTextNode("0 \u043C"));
        get("line").title = "\u0414\u043E \u0441\u043B\u0435\u0434\u0443\u044E\u0449\u0435\u0433\u043E \u043A\u0438\u043B\u043E\u043C\u0435\u0442\u0440\u0430";
      }
      const audioDrive = inCarAudio(() => ({ mode, car }), flash);
      let enteringRace = false;
      const raceLabel = () => unitText(routeLength / 1e3, "\u043A\u043C");
      const recordKey = (distance = endless) => (distance ? "sever.rally.distance." : "sever" + routeLength + ".time.") + Number(assisted);
      const stages = endless ? [] : [...bendNotes, [routeLength, routeLength, 0, 0, bendNotes.at(-1)[4]]];
      const tracker = [{}, {}, {}, {}], current = {}, older = {};
      const motionKeys = ["roadY", "roadPitch", "roadRoll", "poleAge", "polePower", "poleSide", "crashAge", "wakeAge", "crashSpeed", "crashSide", "x", "s", "body", "t", "ht", "headX", "headZ", "seatBack", "headLean", "strikeSide", "strikeUp", "strikeRoll", "strikePitch", "hitHeading", "rough", "distance", "speed", "bodyPitch", "bodyRoll", "roll", "look", "impact", "angle", "gripMotion", "hbReach", "hbLift", "leftGrip", "leftHold", "u", "v", "rpm", "sprayL", "sprayR", "beta", "yawRate", "ax", "az"];
      const put = (o, c) => {
        for (const k of motionKeys) o[k] = c[k];
        o.recoverableHit = c.recoverableHit;
        o.lensKmh = c.speed * 3.6;
        o.gear = c.gear;
        o.shift = c.shift;
        o.fromGear = c.fromGear;
        o.nextGear = c.nextGear;
      };
      let finishedWithRecord = false;
      const iosGame = handheld && (/iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel");
      const fullscreenAPI = () => !!(document.fullscreenEnabled !== false && document.documentElement.requestFullscreen || document.webkitFullscreenEnabled !== false && document.documentElement.webkitRequestFullscreen);
      const appMode = () => handheld && document.documentElement.classList.contains("standalone");
      const copyGame = get("copyGame");
      copyGame.onclick = async () => {
        const link = location.href;
        try {
          await navigator.clipboard.writeText(link);
          copyGame.textContent = tr("\u0421\u0441\u044B\u043B\u043A\u0430 \u0441\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u043D\u0430");
        } catch {
          window.prompt(tr("\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0441\u044B\u043B\u043A\u0443"), link);
        }
      };
      watchDocument("webkitfullscreenerror", screenFallback);
      async function screenSize() {
        if (window.toggleGameFullscreen) {
          window.toggleGameFullscreen();
          return;
        }
        const root = document.documentElement;
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          try {
            await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
          } catch {
            flash(tr("\u041F\u043E\u043B\u043D\u044B\u0439 \u044D\u043A\u0440\u0430\u043D \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0432 \u044D\u0442\u043E\u043C \u043E\u043A\u043D\u0435"));
          }
          return;
        }
        try {
          if (document.fullscreenEnabled !== false && root.requestFullscreen) await root.requestFullscreen();
          else if (document.webkitFullscreenEnabled !== false && root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
          else {
            screenFallback();
            return;
          }
          if (handheld && !document.fullscreenElement && !document.webkitFullscreenElement) {
            setTimeout(() => {
              if (!document.hidden && !document.fullscreenElement && !document.webkitFullscreenElement && !appMode()) screenFallback();
            }, 900);
          }
        } catch {
          screenFallback();
        }
      }
      const click = (id, fn) => get(id).onclick = (e) => {
        e.currentTarget.blur();
        fn();
      };
      click("options", pause);
      click("full", screenSize);
      syncGraphics();
      graphicsSelect.onchange = () => {
        const chosen = graphicsSelect.value;
        if (mode !== "ready" || movie.blocked || !Object.hasOwn(displayModes, chosen)) {
          syncGraphics();
          return;
        }
        displayMode = chosen;
        try {
          localStorage.setItem(graphicsKey, chosen);
        } catch {
        }
        syncGraphics();
        nextRear = null;
        sizeDrive(displayModes[displayMode].width);
        dirty = true;
      };
      click("resume", pause);
      for (const id of ["repeat", "finishMenu", "crashMenu"]) click(id, () => restart());
      for (const id of ["again", "crashStart"]) click(id, restartGrid);
      click("assist", toggleAssist);
      click("hidehud", selectHUD);
      click("wipe", driverWipe);
      const goGlade = () => {
        if (!sprintMode) restart(endless ? rally.practice() : 1060);
      };
      click("gladePractice", endless ? goStraight : goGlade);
      click("chooseRally", () => startRoute(true));
      click("chooseSprint", () => startRoute(false));
      click("newRally", newCourse);
      const hosted = /^https?:$/.test(location.protocol);
      get("copyCode").title = hosted ? "\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0441\u044B\u043B\u043A\u0443 \u043D\u0430 \u044D\u0442\u0443 \u0442\u0440\u0430\u0441\u0441\u0443" : "\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u043A\u043E\u0434 \u0442\u0440\u0430\u0441\u0441\u044B";
      click("copyCode", async () => {
        const value = hosted ? location.href : rallyCode;
        try {
          await navigator.clipboard.writeText(value);
          flash(hosted ? "\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0440\u0430\u0441\u0441\u0443 \u0441\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u043D\u0430" : "\u041A\u043E\u0434 \u0442\u0440\u0430\u0441\u0441\u044B \u0441\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u043D");
        } catch {
          flash("\u041A\u043E\u0434 \u0442\u0440\u0430\u0441\u0441\u044B \xB7 " + rallyCode);
        }
      });
      click("start", () => {
        introGo();
        readyGas = true;
      });
      const repaintRanges = [];
      const resetLean = cameraRange("leanStrength", "lean"), resetImpact = cameraRange("impactStrength", "shake");
      click("resetCamera", () => {
        resetLean();
        resetImpact();
      });
      const seatDefaults = [
        cameraRange("focalLength", "focal", " \u043C\u043C"),
        cameraRange("seatX", "x", " \u0441\u043C"),
        cameraRange("seatY", "y", " \u0441\u043C"),
        cameraRange("seatZ", "forward", " \u0441\u043C"),
        cameraRange("seatPitch", "pitch", "\xB0")
      ];
      click("openAudio", () => {
        setMode("audio");
        audioDrive.show();
      });
      click("closeAudio", pause);
      get("audioPanel").onpointerdown = (e) => {
        if (e.target === get("audioPanel")) pause();
      };
      const speedStart = get("speedStart"), speedEnd = get("speedEnd"), speedFocal = get("speedFocal"), speedPreview = get("speedPreview");
      const speedFields = [speedStart, speedEnd, speedFocal], speedStore = "sever2500.camera.";
      const mmText = (n) => unitText(Number(n.toFixed(1)), "\u043C\u043C");
      try {
        speedLens.enabled = localStorage.getItem(speedStore + "speedEnabled") !== "0";
        speedFocal.max = driverCamera.focal;
        for (const field of speedFields) {
          const initial = localStorage.getItem(speedStore + field.id);
          if (initial !== null && initial.trim() && Number.isFinite(+initial) && +initial >= +field.min && +initial <= +field.max) field.value = initial;
        }
      } catch {
      }
      for (const field of [...speedFields, speedPreview]) {
        field.title = "\u0414\u0432\u043E\u0439\u043D\u043E\u0439 \u0449\u0435\u043B\u0447\u043E\u043A \u0434\u043B\u044F \u0441\u0431\u0440\u043E\u0441\u0430";
        field.oninput = () => showSpeedFields(field !== speedPreview, field);
        field.ondblclick = () => {
          field.value = field.defaultValue;
          field.oninput();
        };
      }
      for (const type of ["input", "dblclick"]) get("focalLength").addEventListener(type, () => showSpeedFields(true));
      showSpeedFields();
      click("seatTab", () => chooseSeatTab(false));
      click("speedLensTab", () => chooseSeatTab(true));
      click("speedLensEnabled", () => {
        speedLens.enabled = !speedLens.enabled;
        showSpeedFields(true);
      });
      click("openSeat", () => {
        setMode("seat");
        speedPreview.value = car.speed > 1 ? Math.round(car.speed * 3.6) : speedLens.end;
        chooseSeatTab(false);
        get("focalLength").focus({ preventScroll: true });
      });
      click("resetSeat", () => {
        if (get("speedPane").hidden) {
          for (const reset of seatDefaults) reset();
          lens();
        } else {
          for (const field of speedFields) field.value = field.defaultValue;
          speedLens.enabled = true;
          speedPreview.value = speedEnd.value;
        }
        showSpeedFields(true);
      });
      click("closeSeat", pause);
      const mirrorSettings = { height: 0, size: 100 };
      const mirrorDefaults = [
        cameraRange("mirrorHeight", "height", " \u0441\u043C", mirrorSettings),
        cameraRange("mirrorSize", "size", "%", mirrorSettings)
      ];
      const mirrorViews = [["mirrorLeft", -1], ["mirrorRight", 1], ["mirrorDriver", 0]];
      for (const [id, k] of mirrorViews) click(id, () => showMirror(k));
      if (phoneLayout) click("openMirrors", () => {
        setMode("mirrors");
        showMirror(-1);
        mirrorPanel.scrollTop = 0;
        get("mirrorHeight").focus({ preventScroll: true });
      });
      click("resetMirrors", () => {
        for (const reset of mirrorDefaults) reset();
      });
      click("closeMirrors", pause);
      for (const v of lensInputs) {
        v.value = v.defaultValue;
        v.oninput = () => {
          bypass = false;
          lens();
        };
      }
      click("optic", () => setMode("lens"));
      click("closeLens", () => setMode("pause"));
      click("compareLens", () => {
        bypass = !bypass;
        lens();
      });
      click("resetLens", () => {
        lensInputs.forEach((v, i) => v.value = lensDefaults[i]);
        bypass = false;
        lens();
      });
      get("pause").onpointerdown = (e) => {
        if (e.target === get("pause")) pause();
      };
      const drivingCodes = ["KeyW", "KeyS", "KeyA", "KeyD", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"];
      watchWindow("keydown", (e) => {
        if (e.target.id === "pioneer-player" && (e.code === "Enter" || e.code === "Space")) return;
        if (get("screenHelp").open || get("touchEditor")?.open) return;
        if (mode === "run" && !movie.blocked && !car.crashing && !photoMode?.open && !window.pioneer?.open && !e.altKey && !e.metaKey && /^(Control|Shift)(Left|Right)$/.test(e.code)) {
          e.preventDefault();
          if (e.repeat || car.gear < 1) return;
          if (car.shift >= 0) { flash("Идёт переключение"); return; }
          const delta = e.code.startsWith("Shift") ? 1 : -1;
          const target = car.gear + delta;
          const topG = gearRatios.length - 1;
          if (target < 1 || target > topG) { flash(target > topG ? "Высшая передача" : "Уже первая"); return; }
          const rpmProj = car.speed * (activeVehicle.rpmFactor || 30.15) * gearRatios[target];
          const isManual = transmissionMode === "manual";
          if (delta < 0 && rpmProj > (isManual ? 6650 : 6100)) { flash("Слишком высокие обороты"); return; }
          if (!isManual && delta > 0 && rpmProj < 1050) { flash("Наберите скорость"); return; }
          gearRequest = delta;
          return;
        }
        if (driverDesk?.open) {
          if (e.key === "Escape" && !e.isComposing && !e.repeat) {
            e.preventDefault();
            driverDesk.escape();
          }
          return;
        }
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const key = e.code;
        if (movie.blocked) return;
        if (desktopPad?.capturing) {
          if (key === "Escape") desktopPad.cancel();
          if (key !== "Tab") e.preventDefault();
          return;
        }
        if (desktopPad && mode === "pause" && !get("keySheet").hidden && key !== "Escape" && key !== "KeyP") return;
        if (key === "KeyL" && !phoneLayout && !e.shiftKey) {
          if (e.isComposing || e.target.isContentEditable || e.target.matches?.("input:not([type=range]),textarea,select")) return;
          e.preventDefault();
          if (!e.repeat) screenSize();
          return;
        }
        if (e.target.tagName === "SELECT") {
          if (key.startsWith("Arrow") || ["Enter", "Space", "Escape", "Home", "End", "PageUp", "PageDown", "Tab"].includes(key)) return;
          if (key === "KeyW") e.target.blur();
        }
        if (e.target.type === "range" && key.startsWith("Arrow")) return;

        if (e.target.tagName === "BUTTON" && (key === "Enter" || key === "Space")) return;
        if (drivingCodes.includes(key) || key === "Escape" || key === "Enter") e.preventDefault();
        if (e.repeat || desktopPad?.active && drivingCodes.includes(key)) return;
        if (key === "KeyV" && !tuning(mode)) {
          e.preventDefault();
          movie.toggle();
          return;
        }
        if (key === "KeyM") {
          audioDrive.toggle();
          return;
        }
        if (mode === "run" && drivingCodes.includes(key)) audioDrive.wake();
        if (photoMode?.open) {
          if (key === "Escape" || key === "F12") {
            e.preventDefault();
            photoMode.close();
          }
          return;
        }
        if (key === "Escape" || key === "KeyP") {
          pause();
          return;
        }
        if (mode === "audio") return;
        if (key === "KeyF") {
          screenSize();
          return;
        }
        if (phoneLayout && key === "KeyB") {
          bypass = !bypass;
          lens();
          movie.changed();
          return;
        }
        if (key === "KeyG" && mode === "ready") {
          goGlade();
          return;
        }
        if (key === "KeyJ" && mode === "ready" && endless) {
          goStraight(e.shiftKey);
          return;
        }
        if (key === "KeyN" && endless) {
          nextTraining();
          return;
        }
        if (key === "KeyR") {
          restartGrid();
          return;
        }
        if (mode === "pause" || tuning(mode)) {
          if (key === "Enter") pause();
          return;
        }
        if (mode === "crash" || car.crashing) {
          if (!car.recoverableHit && key === "Enter") restartGrid();
          return;
        }
        if (key === "KeyH") {
          selectHUD();
          return;
        }
        if (key === "KeyC") {
          coDriver.setEnabled(!coDriver.enabled);
          flash(coDriver.enabled ? "Штурман вкл." : "Штурман выкл.");
          syncExtraUI();
          return;
        }
        if (key === "F12") {
          e.preventDefault();
          if (mode === "run") { returnMode = "run"; photoMode.enter(); }
          return;
        }
        if (key === "KeyE") {
          if (mode === "run") driverWipe();
          return;
        }
        if (key === "Enter") {
          if (mode === "done") {
            if (sprintMode) restartGrid();
            else restart();
          } else if (mode === "ready") {
            introGo();
            readyGas = !phoneLayout && !desktopPad?.active;
          }
          return;
        }
        if (!drivingCodes.includes(key)) return;
        if (mode === "done") return;
        if (["KeyW", "ArrowUp", "KeyS", "ArrowDown"].includes(key)) introGo();
        keys.add(key);
      });
      watchWindow("keyup", (e) => keys.delete(e.code));
      watchWindow("blur", unfocus);
      watchDocument("visibilitychange", () => {
        if (document.hidden) unfocus();
        clockLast = performance.now();
      });
      canvas.onpointerdown = (e) => {
        if (car.crashing || car.wakeAge < 0.62 || drag || e.pointerType === "touch" && !e.isPrimary) return;
        if (tuning(mode)) {
          pause();
          return;
        }
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: userYaw, pitch: lookUp };
        canvas.setPointerCapture(e.pointerId);
      };
      canvas.onpointermove = (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        userYaw = driveClamp(drag.yaw + (e.clientX - drag.x) * 1.78 / canvas.clientWidth, -0.8, 0.68);
        lookUp = driveClamp(drag.pitch - (e.clientY - drag.y) * 1.16 / (outputRect ? canvas.clientWidth * 9 / 16 : canvas.clientHeight), -0.36, 0.235);
        dirty = true;
      };
      canvas.onlostpointercapture = canvas.onpointercancel = canvas.onpointerup = (e) => {
        if (drag?.id === e.pointerId) drag = null;
      };
      document.querySelectorAll("#touch button").forEach((b) => {
        const code = b.dataset.key;
        b.onpointerdown = (e) => {
          if (mode !== "run") return;
          e.preventDefault();
          b.setPointerCapture(e.pointerId);
          audioDrive.wake();
          b.dataset.pointer = String(e.pointerId);
          keys.add(code);
          b.classList.add("down");
        };
        b.onlostpointercapture = b.onpointerup = b.onpointercancel = (e) => {
          if (b.dataset.pointer !== String(e.pointerId)) return;
          delete b.dataset.pointer;
          keys.delete(code);
          b.classList.remove("down");
        };
      });
      const rearPeriod = 1e3 / 30;
      let nextRear = null, previousHits = 0;
      async function replayRide(tape, frames, progress, signal) {
        const restore = takeSnapshot(), live = takeSettings(), width = canvas.width, height = canvas.height;
        const samples = cockpit.samples;
        function size(w2, h2, aa) {
          if (cockpit.samples !== aa) {
            cockpit.dispose();
            cockpit.samples = aa;
          }
          sizeDrive(w2, h2);
        }
        let prior = null;
        function next(index) {
          const first = index * rideTicksPerFrame, end = Math.min(first + rideTicksPerFrame, tape.ticks.length);
          const states = [];
          for (let base = first; base < end; base += rideTicksPerBlock) {
            for (let j = base; j < Math.min(base + rideTicksPerBlock, end); j++) {
              const tick = tape.ticks[j];
              if (prior !== tick.config) {
                prior = tick.config;
                setView(prior);
                updateLanternWords.playback?.(prior.inscription);
              }
              userYaw = tick.yaw;
              lookUp = tick.pitch;
              userRoll = tick.roll;
              if (tick.wipe) wipeNow(car.t);
              driveTick(tick.input);
            }
            const sound = prior.audio;
            const state = driveSoundState(car, sound.surface * 0.01, base === 0, Math.min(end - base, rideTicksPerBlock) / rideTickRate);
            state.exhaust = sound.exhaust * 0.01;
            state.mix = sound;
            states.push(state);
          }
          window.pioneer.playback(tape.ticks[end - 1].radio);
          draw(1, null, true);
          return states;
        }
        try {
          exportingMovie = true;
          tape.start();
          size(rideVideo.width, rideVideo.height, Math.min(4, renderer.capabilities.maxSamples));
          return await encodeRide(canvas, frames, next, progress, signal, tape.ticks.length, tape.radio.cues);
        } finally {
          window.pioneer.playback(null);
          updateLanternWords.playback?.(null);
          restore();
          setView(live);
          exportingMovie = false;
          if (phoneLayout) size(width, height, samples);
          else {
            if (cockpit.samples !== samples) {
              cockpit.dispose();
              cockpit.samples = samples;
            }
            desktopSize(true);
          }
          nextRear = null;
          draw(1);
          clockLast = performance.now();
          frameStats.previous = null;
          dirty = true;
        }
      }
      const movie = rideRecorder({
        get,
        click,
        mode: () => mode,
        home: () => returnMode,
        pause,
        flash,
        display,
        settings: takeSettings,
        checkpoint: takeSnapshot,
        replay: replayRide
      });
      onWipeStroke = () => movie.wiped();
      let shotCar = null, shotClock = 0, lastShot = null, shotLens = null, shotReady = false, renderTimer = 0, waterClock = 0;
      let frameLimit = 0, frameDeadline = null, exportingMovie = false;
      let qualityTip = null;
      let languagePicker, driverDesk, desktopPad, touchLayout;
      let hudHint = null, musicHint = null, revArc = null, revStep = -1;
      let hudRefs = null, hudPrev = {};
      const crashSeqTimers = [];
      const saveOdo = () => {
        if (!odoDirty) return;
        try { localStorage.setItem(odoKey, String(lifetimeMeters)); odoDirty = false; odoLastSaved = lifetimeMeters; } catch {}
      };
      watchWindow("pagehide", saveOdo);
      document.addEventListener("visibilitychange", () => { if (document.hidden) saveOdo(); }, { signal: lifetime.signal });
      const ghostKey = () => (dailyMeta ? "daily:" + dailyMeta.day : endless ? "rally:" + rallyCode : "sprint") + ":" + activeVehicle.id;
      let ghostOn = (() => { try { return localStorage.getItem("minus34.ghostOn.v1") !== "0"; } catch { return true; } })();
      const ghostRecorder = createGhostRecorder();
      const ghostVisual = createGhostVisual(T, world);
      const coDriver = createCoDriver({ getLang: () => langCode() });
      const haptics = createHaptics();
      const drs = createDRS({
        initialEnabled: lightPhone || graphicsVariant !== "full",
        onApply(patch) {
          if (patch.cabinAA !== undefined) applyCabinAA(patch.cabinAA, false);
          if (patch.scale !== undefined && Math.abs(patch.scale - desktopPercent) >= 1) {
            desktopPercent = patch.scale;
            detail.glassScale = patch.scale < 70 ? 0.5 : 2 / 3;
            desktopSize(true);
          }
          if (patch.weakShadow !== undefined) detail.weakShadow = patch.weakShadow;
          if (patch.trees !== undefined) detail.trees = patch.trees;
          if (patch.compactShadows !== undefined) detail.compactShadows = patch.compactShadows;
        }
      });
      const activeGamepad = () => {
        try {
          return Array.from(navigator.getGamepads?.() || []).find((p) => p && p.connected) || null;
        } catch { return null; }
      };
      const drawPhotoFrame = () => {
        draw(1, performance.now(), false);
        if (photoMode?.bokeh > 0.01) {
          if (!shotLens) shotLens = createMenuGlass(T, renderer, canvas);
          shotLens(shotClock, photoMode.bokeh);
        }
      };
      photoMode = createPhotoMode({
        get,
        onRenderFrame: () => { dirty = true; drawPhotoFrame(); },
        onToggle(opening) {
          if (opening) {
            clearKeys();
            drag = null;
          } else {
            userYaw = lookUp = 0;
            setMode(returnMode === "ready" ? "ready" : "run");
          }
        }
      });
      function applyWeatherPreset(id, save = true) {
        if (save) saveWeatherId(id);
        activeWeather = getWeather(id);
        lightUniforms.fogDensityScale.value = activeWeather.fogDensity;
        lightUniforms.ambientSky.value.set(...activeWeather.ambientRGB);
        lightUniforms.weatherAir.value.set(...activeWeather.airRGB);
        lightUniforms.weatherClearingAir.value.set(...activeWeather.clearingAirRGB);
        lightUniforms.weatherBeamTint.value.set(...activeWeather.beamTint);
        lightUniforms.weatherMoon.value = activeWeather.moonGlow;
        lightUniforms.weatherAurora.value = activeWeather.aurora;
        lightUniforms.weatherDusk.value = activeWeather.duskGlow;
        lightUniforms.weatherClouds.value = activeWeather.cloudCover;
        lightUniforms.weatherStars.value = activeWeather.starVis;
        lightUniforms.weatherIceGloss.value = activeWeather.iceGloss;
        u.frostEdge.value = activeWeather.frost;
        u.dashGlow.value = activeWeather.dashGlow;
        dirty = true;
      }
      function applyVehiclePreset(id, save = true) {
        const prevCabinType = activeVehicle.cabinType || "euro";
        if (save) saveVehicleId(id);
        activeVehicle = getVehicle(id);
        const nextCabinType = activeVehicle.cabinType || "euro";
        if (save && nextCabinType !== prevCabinType) {
          const reopenPause = mode === "pause";
          const curHash = location.hash || (endless ? "#rally=" + rallyCode : "#sprint");
          startRoute(endless, curHash, true, reopenPause);
          return;
        }
        driveMass = activeVehicle.mass;
        frontDist = activeVehicle.frontDist;
        rearDist = activeVehicle.rearDist;
        driveWB = frontDist + rearDist;
        gearRatios = activeVehicle.gearRatios;
        topSpeedKmh = activeVehicle.topSpeedKmh;
        upshiftRpm = activeVehicle.upshiftRpm;
        if (typeof car !== "undefined" && car && car.gear >= gearRatios.length) { car.gear = gearRatios.length - 1; car.nextGear = car.gear; }
        if (cabinStyleCtrl) cabinStyleCtrl.apply(activeVehicle);
        else {
          const nt = activeVehicle.needleTint;
          room.traverse((o) => {
            if (o.isMesh && o.material?.userData?.isClusterNeedle) {
              o.material.color.setRGB(nt[0], nt[1], nt[2]);
            }
          });
        }
        ghostVisual.setData(loadGhost(ghostKey()));
        dirty = true;
      }
      function showDailyBoard() {
        const panelEl = get("dailyBoardPanel");
        const metaEl = get("dailyBoardMeta");
        const listEl = get("dailyBoardList");
        if (!panelEl) return;
        const info = dailyRallyInfo();
        const rows = readDailyBoard(info.day);
        metaEl.textContent = info.day + " · Трасса #" + info.code;
        listEl.replaceChildren();
        if (!rows.length) {
          const li = document.createElement("li");
          li.className = "dailyEmpty";
          li.textContent = "Пока нет заездов за сегодня. Будьте первым!";
          listEl.append(li);
        } else {
          rows.forEach((r, i) => {
            const li = document.createElement("li");
            const left = document.createElement("span");
            left.textContent = (i + 1) + ". " + r.name + " · " + getVehicle(r.car).name;
            const right = document.createElement("span");
            right.textContent = formatDistance(r.meters) + " · " + display(r.time);
            li.append(left, right);
            listEl.append(li);
          });
        }
        panelEl.hidden = false;
      }
      let syncExtraUI = () => {};
      function setupExtraUI() {
        // Daily Rally modal buttons
        const dbClose = get("dailyBoardClose");
        const dbPlay = get("dailyBoardPlay");
        const dbPanel = get("dailyBoardPanel");
        if (dbClose) dbClose.onclick = () => { dbPanel.hidden = true; };
        if (dbPanel) dbPanel.onclick = (e) => { if (e.target === dbPanel) dbPanel.hidden = true; };
        if (dbPlay) dbPlay.onclick = () => {
          dbPanel.hidden = true;
          const info = dailyRallyInfo();
          startRoute(true, info.hash);
        };
        // Pause menu extra controls (DRS Auto-Quality, Tree LOD, Half-res Fog, Ghost, Co-driver, Haptics, Weather, Car, Photo Mode)
        const qBox = get("quality");
        if (qBox && !get("extraControls")) {
          const wrap = document.createElement("div");
          wrap.id = "extraControls";
          wrap.innerHTML = `
            <div class="extraRow"><span>Авто-качество (DRS)</span><button type="button" id="toggleDRS" class="extraToggle"></button></div>
            <div class="extraRow"><span>LOD деревьев</span><button type="button" id="toggleTreeLOD" class="extraToggle"></button></div>
            <div class="extraRow"><span>Погода</span><select id="selectWeather" class="extraSelect"></select></div>
            <div class="extraRow"><span>Автомобиль</span><select id="selectVehicle" class="extraSelect"></select></div>
            <div class="extraRow"><span>Коробка передач</span><button type="button" id="toggleTransmission" class="extraToggle"></button></div>
            <div class="extraRow"><span>Призрак (рекорд)</span><button type="button" id="toggleGhost" class="extraToggle"></button></div>
            <div class="extraRow"><span>Штурман (голос · C)</span><button type="button" id="toggleCoDriver" class="extraToggle"></button></div>
            <div class="extraRow"><span>Вибрация / руль</span><button type="button" id="toggleHaptics" class="extraToggle"></button></div>
            <div class="extraRow"><span>Фоторежим (F12)</span><button type="button" id="openPhotoMode" class="extraToggle">Открыть</button></div>
            <div class="extraRow"><span>Деревни и АЗС</span><button type="button" id="toggleKarelia" class="extraToggle"></button></div>
            <div class="extraRow"><span>Пробег (одометр)</span><span id="odometerValue" class="extraOdo"></span></div>
            <div class="extraRow"><span>Ралли дня</span><button type="button" id="openDailyBoard" class="extraToggle">Таблица</button></div>
            <div class="extraCredit">КПП: <kbd>Ctrl</kbd> / <kbd>Shift</kbd> · Дворники: <kbd>E</kbd> (вкл/выкл) · ВАЗ-2101 (салон, звук, физика), деревни, АЗС и одометр: <a href="https://github.com/GitPolyakoff/severny-les/tree/mod/kopeyka" target="_blank" rel="noopener noreferrer">GitPolyakoff/severny-les</a> (<a href="https://github.com/imperatoranton/severny-les/pull/2" target="_blank" rel="noopener noreferrer">PR #2</a>) · Poly Haven CC0</div>
          `;
          qBox.append(wrap);
          const sw = wrap.querySelector("#selectWeather");
          for (const wi of WEATHER_LIST) sw.add(new Option(weatherLabel(wi.id, langCode()), wi.id));
          sw.onchange = () => { applyWeatherPreset(sw.value, true); syncExtraUI(); };
          const sv = wrap.querySelector("#selectVehicle");
          for (const vi of VEHICLE_LIST) sv.add(new Option(vi.name + " · " + vi.drivetrain, vi.id));
          sv.onchange = () => { applyVehiclePreset(sv.value, true); syncExtraUI(); };
          wrap.querySelector("#toggleTransmission").onclick = () => {
            transmissionMode = transmissionMode === "manual" ? "auto" : "manual";
            try { localStorage.setItem(transKey, transmissionMode); } catch {}
            if (car) { car.manualHold = false; car.wait = 0; }
            if (typeof refresh === "function" && car) refresh();
            flash(transmissionMode === "manual" ? "МКПП (Ctrl ↓ / Shift ↑)" : "АКПП (автомат)");
            syncExtraUI();
          };
          wrap.querySelector("#toggleDRS").onclick = () => { drs.setEnabled(!drs.enabled); drs.reset(desktopPercent); syncExtraUI(); };
          wrap.querySelector("#toggleTreeLOD").onclick = () => {
            detail.trees = !detail.trees;
            try { localStorage.setItem("minus34.treeLOD.v1", detail.trees ? "1" : "0"); } catch {}
            dirty = true;
            syncExtraUI();
          };
          wrap.querySelector("#toggleGhost").onclick = () => {
            ghostOn = !ghostOn;
            try { localStorage.setItem("minus34.ghostOn.v1", ghostOn ? "1" : "0"); } catch {}
            ghostVisual.setEnabled(ghostOn);
            dirty = true;
            syncExtraUI();
          };
          wrap.querySelector("#toggleCoDriver").onclick = () => { coDriver.setEnabled(!coDriver.enabled); syncExtraUI(); };
          wrap.querySelector("#toggleHaptics").onclick = () => { haptics.setEnabled(!haptics.enabled); syncExtraUI(); };
          wrap.querySelector("#openPhotoMode").onclick = () => {
            get("pause").hidden = true;
            photoMode.enter();
          };
          wrap.querySelector("#toggleKarelia").onclick = () => {
            kareliaWorld.setEnabled(!kareliaWorld.enabled);
            dirty = true;
            syncExtraUI();
          };
          wrap.querySelector("#openDailyBoard").onclick = () => {
            showDailyBoard();
          };
        }
        syncExtraUI = () => {
          const t = (id, on) => {
            const el = get(id);
            if (!el) return;
            el.setAttribute("aria-pressed", String(!!on));
            el.textContent = on ? "Вкл." : "Выкл.";
          };
          t("toggleDRS", drs.enabled);
          t("toggleTreeLOD", detail.trees);
          t("toggleGhost", ghostOn);
          t("toggleCoDriver", coDriver.enabled);
          t("toggleHaptics", haptics.enabled);
          t("toggleKarelia", kareliaWorld.enabled);
          const trBtn = get("toggleTransmission");
          if (trBtn) {
            const isM = transmissionMode === "manual";
            trBtn.setAttribute("aria-pressed", String(isM));
            trBtn.textContent = isM ? "Механика" : "Автомат";
          }
          const odoEl = get("odometerValue");
          if (odoEl) odoEl.textContent = (lifetimeMeters / 1000).toLocaleString(langCode() === "ru" ? "ru-RU" : "en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " км";
          const sw = get("selectWeather"); if (sw) sw.value = activeWeather.id;
          const sv = get("selectVehicle"); if (sv) sv.value = activeVehicle.id;
        };
        syncExtraUI();
      }
      // WebGL context lost / restored recovery handlers
      const onContextLost = (e) => {
        e.preventDefault();
        contextLost = true;
        const banner = get("contextLostBanner");
        if (banner) banner.hidden = false;
      };
      const onContextRestored = () => {
        contextLost = false;
        const banner = get("contextLostBanner");
        if (banner) banner.hidden = true;
        nextRear = null;
        resetGlass();
        dirty = true;
      };
      canvas.addEventListener("webglcontextlost", onContextLost, { signal: lifetime.signal });
      canvas.addEventListener("webglcontextrestored", onContextRestored, { signal: lifetime.signal });
      const radioHelp = {
        ru: ["\u041C\u0430\u0433\u043D\u0438\u0442\u043E\u043B\u0430", "\u041F\u0443\u0441\u043A / \u043F\u0430\u0443\u0437\u0430", "\u0422\u0440\u0435\u043A\u0438", "\u0414\u0435\u0440\u0436\u0430\u0442\u044C \u0434\u043B\u044F \u043F\u0440\u0438\u0431\u043B\u0438\u0436\u0435\u043D\u0438\u044F", "\u0412\u0435\u0441\u044C \u0437\u0432\u0443\u043A", "\u041F\u0430\u0443\u0437\u0430 \u2192 Pioneer \u2192 \u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u043C\u0443\u0437\u044B\u043A\u0443"],
        en: ["Stereo", "Play / pause", "Tracks", "Hold to zoom", "Mute all", "Pause \u2192 Pioneer \u2192 Add music"],
        de: ["Radio", "Start / Pause", "Titel", "Zum Zoomen halten", "Ton an / aus", "Pause \u2192 Pioneer \u2192 Musik hinzuf\xFCgen"],
        fr: ["Autoradio", "Lecture / pause", "Pistes", "Maintenir pour zoomer", "Son g\xE9n\xE9ral", "Pause \u2192 Pioneer \u2192 Ajouter de la musique"],
        es: ["Radio", "Reproducir / pausar", "Pistas", "Mant\xE9n para acercar", "Silenciar todo", "Pausa \u2192 Pioneer \u2192 A\xF1adir m\xFAsica"],
        pt: ["R\xE1dio", "Tocar / pausar", "Faixas", "Segure para ampliar", "Silenciar tudo", "Pausa \u2192 Pioneer \u2192 Adicionar m\xFAsica"],
        ar: ["\u0627\u0644\u0645\u0633\u062C\u0644", "\u062A\u0634\u063A\u064A\u0644 / \u0625\u064A\u0642\u0627\u0641 \u0645\u0624\u0642\u062A", "\u0627\u0644\u0645\u0642\u0627\u0637\u0639", "\u0627\u0636\u063A\u0637 \u0645\u0637\u0648\u0644\u064B\u0627 \u0644\u0644\u062A\u0642\u0631\u064A\u0628", "\u0643\u062A\u0645 \u0627\u0644\u0643\u0644", "\u0625\u064A\u0642\u0627\u0641 \u0645\u0624\u0642\u062A \u2190 Pioneer \u2190 \u0625\u0636\u0627\u0641\u0629 \u0645\u0648\u0633\u064A\u0642\u0649"],
        ja: ["\u30AA\u30FC\u30C7\u30A3\u30AA", "\u518D\u751F / \u4E00\u6642\u505C\u6B62", "\u66F2\u306E\u5207\u66FF", "\u9577\u62BC\u3057\u3067\u62E1\u5927", "\u5168\u97F3\u58F0\u306E\u5207\u66FF", "\u30DD\u30FC\u30BA \u2192 Pioneer \u2192 \u97F3\u697D\u3092\u8FFD\u52A0"],
        zh: ["\u8F66\u8F7D\u97F3\u54CD", "\u64AD\u653E / \u6682\u505C", "\u5207\u6B4C", "\u6309\u4F4F\u653E\u5927", "\u5168\u90E8\u9759\u97F3", "\u6682\u505C \u2192 Pioneer \u2192 \u6DFB\u52A0\u97F3\u4E50"]
      };
      let radioTip = null, tipTimer = null;
      lifetime.signal.addEventListener("abort", hidePioneerHint, { once: true });
      let introVariant = -1;
      const rallyInvites = [
        "\u0414\u043B\u044F \u043F\u043E\u043B\u043D\u043E\u0433\u043E \u043F\u043E\u0433\u0440\u0443\u0436\u0435\u043D\u0438\u044F \u0432\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u043C\u0443\u0437\u044B\u043A\u0443,|\u043F\u043E\u0434 \u043A\u043E\u0442\u043E\u0440\u0443\u044E \u0445\u043E\u0447\u0435\u0442\u0441\u044F \u0435\u0445\u0430\u0442\u044C \u0432\u0441\u044E \u043D\u043E\u0447\u044C.",
        "\u0415\u0441\u043B\u0438 \u0432\u0434\u0440\u0443\u0433 \u0437\u0430\u0445\u043E\u0447\u0435\u0442\u0441\u044F \u0441\u0434\u0435\u043B\u0430\u0442\u044C \u043C\u0443\u0437\u044B\u043A\u0443 \u043F\u043E\u0433\u0440\u043E\u043C\u0447\u0435,|\u0441\u043D\u0438\u043C\u0438\u0442\u0435 \u044D\u0442\u043E\u0442 \u043C\u043E\u043C\u0435\u043D\u0442. \u041E\u0442\u043C\u0435\u0442\u044C\u0442\u0435 \u043C\u0435\u043D\u044F \u0432 \u0441\u0442\u043E\u0440\u0438\u0441 \u2014 \u044F \u0438\u043C \u043F\u043E\u0434\u0435\u043B\u044E\u0441\u044C.",
        "\u0425\u043E\u0447\u0443 \u0441\u043E\u0431\u0440\u0430\u0442\u044C \u044D\u0442\u0443 \u043D\u043E\u0447\u044C \u0438\u0437 \u0432\u0430\u0448\u0438\u0445 \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0445 \u0432\u0438\u0434\u0435\u043E.|\u041E\u0442\u043C\u0435\u0442\u044C\u0442\u0435 \u043C\u0435\u043D\u044F \u0432 \u0441\u0442\u043E\u0440\u0438\u0441 \u2014 \u044F \u043F\u043E\u0434\u0435\u043B\u044E\u0441\u044C \u0438\u043C\u0438 \u0443 \u0441\u0435\u0431\u044F."
      ];
      setupDesktop();
      setupExtraUI();
      lens();
      restart();
      try {
        primeDrive();
      } catch (error2) {
        console.warn("\u041F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u0430 \u043F\u0440\u0435\u0434\u0432\u0430\u0440\u0438\u0442\u0435\u043B\u044C\u043D\u0430\u044F \u043E\u0442\u0440\u0438\u0441\u043E\u0432\u043A\u0430", error2);
      }
      if (launch) {
        if (launch.record) movie.toggle();
        introGo();
        readyGas = false;
        if (launch.reopenPause) {
          if (hudHint) hudHint.hidden = true;
          if (musicHint) musicHint.hidden = true;
          pause();
          syncExtraUI();
        }
      }
      if (mode === "ready") titleFrame(performance.now());
      else draw(1);
      dirty = false;
      clockLast = performance.now();
      get("load").hidden = true;
      window.pioneer.bind(
        () => {
          dirty = true;
        },
        () => {
          if (mode === "run") pause();
        },
        () => mode,
        () => driverDesk?.open || desktopPad?.capturing || movie.blocked || !get("languageBackdrop").hidden || get("screenHelp").open || get("touchEditor")?.open || mode === "pause" && !get("keySheet").hidden,
        audioDrive.toggle,
        screenSize
      );
      if (!launch) driverDesk?.offer();
      if (!driverDesk?.open) offerQualityTip();
      drs.setCeiling(desktopPercent);
      drs.reset(desktopPercent);
      window.isReady = true;
      portal?.loadingFinished?.();
      requestAnimationFrame(animate);
    }
}
