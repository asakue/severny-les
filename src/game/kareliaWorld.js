// Karelian villages, fences, lit wooden houses, road signs, and Soviet A-76 / AI-93 gas stations (AZS).
// Adapted from PR #2 in imperatoranton/severny-les by @GitPolyakoff (Polyakoff):
//   https://github.com/imperatoranton/severny-les/pull/2 (commit c5b247534d7db044a382c06a0e79c33f89ccfe95)
// Textures (CC0, Poly Haven):
//   - weathered_brown_planks (https://polyhaven.com/a/weathered_brown_planks)
//   - rusty_metal_02         (https://polyhaven.com/a/rusty_metal_02)
//   - concrete_floor_02      (https://polyhaven.com/a/concrete_floor_02)

const STORAGE_KEY = "minus34.karelia.v1";

export function isKareliaEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setKareliaEnabled(on) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
  } catch {}
  return !!on;
}

function makeFallbackTexture(T, r, g, b) {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new T.DataTexture(data, 1, 1, T.RGBAFormat);
  tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createKareliaWorld({ T, world, lightUniforms, roadX, roadSurface, roadSlope, outerWidening }) {
  let enabled = isKareliaEnabled();
  let disposed = false;
  const tiles = new Map();
  const snow = 0xdce3ec;
  const wood = 0x5b4636;

  // Village names, AZS signs, fuel pump labels (А-76 / АИ-93), and speed limit 40 sign
  const atlas = document.createElement("canvas");
  atlas.width = 768;
  atlas.height = 8 * 192;
  const g = atlas.getContext("2d");
  ["СОСНОВКА", "ЛАМБА", "ШУЯ", "КЕДРОВО", "А З С", "А-76", "АИ-93", "40"].forEach((label, i) => {
    g.save();
    g.translate(0, i * 192);
    g.fillStyle = i === 4 ? "#225080" : "#e5e3d7";
    g.fillRect(0, 0, 768, 192);
    g.strokeStyle = "#1d2020";
    g.lineWidth = 7;
    g.strokeRect(10, 10, 748, 172);
    if (i === 7) {
      g.clearRect(0, 0, 768, 192);
      g.scale(4, 1);
      g.beginPath();
      g.arc(96, 96, 86, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#bb2515";
      g.lineWidth = 18;
      g.stroke();
    }
    g.fillStyle = i === 4 ? "#fff5df" : "#13171a";
    g.textAlign = "center";
    g.font = "bold " + (i === 7 ? 95 : 115) + "px Arial";
    g.fillText(label, i === 7 ? 96 : 384, 134, i === 7 ? 132 : 710);
    g.restore();
  });
  const boardMap = new T.CanvasTexture(atlas);
  boardMap.anisotropy = 4;

  // Fallback neutral 1×1 textures while external CC0 Poly Haven JPEGs stream in asynchronously
  const fallbackPine = makeFallbackTexture(T, 128, 104, 84);
  const fallbackIron = makeFallbackTexture(T, 118, 92, 82);
  const fallbackStone = makeFallbackTexture(T, 132, 134, 138);
  const loadedTextures = [];

  const material = new T.ShaderMaterial({
    uniforms: {
      ...lightUniforms,
      boards: { value: boardMap },
      pine: { value: fallbackPine },
      iron: { value: fallbackIron },
      stone: { value: fallbackStone }
    },
    vertexShader: `
      attribute vec3 porch;
      attribute float style;
      varying float localFace;
      varying float id;
      varying vec3 bulb;
      varying vec3 P, N, tint;
      varying vec2 st, texcoord;
      void main() {
        localFace = normal.z + 2.0 * normal.x;
        bulb = porch;
        id = style;
        st = uv;
        vec3 scaleB = vec3(
          length(instanceMatrix[0].xyz),
          length(instanceMatrix[1].xyz),
          length(instanceMatrix[2].xyz)
        );
        vec2 meters = abs(normal.x) > 0.5 ? scaleB.zy : abs(normal.z) > 0.5 ? scaleB.xy : scaleB.xz;
        texcoord = (uv - 0.5) * meters * 0.46 + fract(instanceMatrix[3].xy * 0.37);
        P = (instanceMatrix * vec4(position, 1.0)).xyz;
        N = normalize(mat3(instanceMatrix) * normal);
        #ifdef USE_INSTANCING_COLOR
          tint = instanceColor;
        #else
          tint = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (P - cameraPosition), 1.0);
      }`,
    fragmentShader: `
      uniform vec3 car, aim, ambientSky, weatherBeamTint, weatherAir, weatherClearingAir;
      uniform vec4 lamps[6];
      uniform sampler2D boards, pine, iron, stone;
      uniform float skyGlow, clearing, fogDensityScale, fogLimit;
      varying vec2 texcoord, st;
      varying vec3 bulb, P, N, tint;
      varying float id, localFace;

      void main() {
        float sid = floor(id + 0.5);
        float lface = floor(localFace + 0.5);
        vec3 ray = P - car;
        float d = length(ray);
        vec3 L = ray / max(d, 0.01);
        float mu = dot(aim, L);
        float beam = smoothstep(0.86, 0.992, mu) * (1.0 - smoothstep(-0.03, 0.19, L.y - aim.y)) * max(0.12, dot(-L, N)) * 95.0 / (25.0 + d * d);
        vec3 light = vec3(0.042, 0.057, 0.086) * (0.42 + skyGlow) * (0.72 + 0.41 * N.y) + ambientSky * 1.45 + weatherBeamTint * beam;
        for (int i = 0; i < 4; i++) {
          vec3 v = lamps[i].xyz - P;
          float d2 = dot(v, v);
          light += vec3(1.0, 0.52, 0.21) * max(0.0, dot(N, v)) * inversesqrt(d2 + 0.01) * 8.0 / (4.0 + d2);
        }
        if (sid == 10.0 || sid == 16.0 || sid == 17.0) light += vec3(0.39, 0.36, 0.25) * (0.6 + 0.4 * N.y);

        vec3 pool = bulb - P;
        light += vec3(0.88, 0.39, 0.105) * max(0.09, dot(normalize(pool + vec3(0.0, 0.001, 0.0)), N)) / (0.35 + dot(pool, pool) * 2.1);

        if (sid == 11.0) {
          vec3 albedo = texture2D(pine, texcoord).rgb;
          light *= 0.35 + albedo * 1.52;
        } else if (sid == 10.0 || sid == 13.0) {
          light *= 0.59 + 0.87 * texture2D(iron, texcoord).rgb;
        } else if (sid == 14.0) {
          light *= 0.28 + 1.23 * texture2D(stone, texcoord).rgb;
        }

        vec3 c = tint * light;
        if ((id > 0.5 && id < 3.0) || sid == 15.0) {
          vec3 R = reflect(L, N);
          float sky = smoothstep(-0.125, 0.11, R.y);
          c += vec3(0.07, 0.10, 0.15) * (0.18 + 0.82 * sky) * (0.12 + pow(max(1e-4, 1.0 - abs(dot(N, L))), 3.0));
          for (int j = 0; j < 3; j++) {
            vec3 lv = lamps[j].xyz - P;
            c += vec3(1.0, 0.72, 0.47) * pow(max(1e-4, dot(R, normalize(lv + vec3(0.0, 0.001, 0.0)))), 120.0) * 14.0 / (16.0 + dot(lv, lv));
          }
        }
        if (id > 0.5 && id < 9.5 && (id >= 3.0 || lface == 1.0 || (abs(id - 1.4) < 0.05 && lface == -2.0))) {
          vec2 pane = st - 0.5;
          float rim = 1.0 - smoothstep(0.21, 0.56, max(abs(pane.x), abs(pane.y)));
          float lace = 0.64 + 0.17 * sin(st.x * 22.0 + P.x) * (1.0 - smoothstep(10.0, 28.0, d));
          float curtain = mix(lace, 1.0, 1.0 - smoothstep(0.19, 0.35, abs(pane.x)));
          c += tint * id * (0.12 + 0.47 * rim) * curtain * (1.0 - 0.52 * st.y);
        }
        if (((id > 0.5 && id < 2.1) || sid == 15.0) && (lface == 1.0 || (abs(id - 1.4) < 0.05 && lface == -2.0))) {
          vec2 aa = vec2(clamp(0.0037 * d / max(0.32, abs(dot(L, N))), 0.017, 0.19));
          float panes = abs(id - 1.4) < 0.05 && lface == -2.0 ? 6.0 : 3.0;
          vec2 dst = vec2(abs(fract(st.x * panes + 0.5) - 0.5) / panes, abs(st.y - 0.68));
          if (abs(id - 1.27) < 0.03) dst = vec2(abs(st.x - 0.5), 1.0);
          vec2 mask = 1.0 - smoothstep(vec2(0.022) - aa * 0.6, vec2(0.022) + aa * 0.6, dst);
          mask *= min(vec2(1.0), 0.068 / aa);
          c = mix(c, light * vec3(0.11, 0.06, 0.03), max(mask.x, mask.y));
        }
        if ((sid == 16.0 || sid == 17.0) && abs(lface) == 1.0) {
          vec2 label = (st - vec2(0.5, 0.63)) / vec2(0.77, 0.33) + 0.5;
          vec2 f = vec2(clamp(0.003 * d, 0.008, 0.14));
          vec2 fuel = vec2(0.04 + 0.92 * clamp(label.x, 0.0, 1.0), ((sid == 16.0 ? 2.0 : 1.0) + 0.1 + 0.8 * clamp(label.y, 0.0, 1.0)) / 8.0);
          vec3 ink = texture2D(boards, fuel).rgb;
          vec2 face = 1.0 - smoothstep(vec2(0.385, 0.165) - f * 0.5, vec2(0.385, 0.165) + f * 0.5, abs(st - vec2(0.5, 0.63)));
          c = mix(c, ink * ink * light, face.x * face.y);
          vec2 meter = 1.0 - smoothstep(vec2(0.33, 0.105) - f * 0.5, vec2(0.33, 0.105) + f * 0.5, abs(st - vec2(0.5, 0.215)));
          c = mix(c, vec3(0.015, 0.019, 0.023), meter.x * meter.y);
        }
        if (id < -0.5 && lface == 1.0) {
          vec4 ink = texture2D(boards, vec2(0.01 + 0.98 * st.x, (8.0 + sid + 0.02 + 0.96 * st.y) / 8.0));
          if (sid == -8.0 && length(st - 0.5) > 0.49) discard;
          c = ink.rgb * ink.rgb * (light + vec3(0.045 + 1.6 * beam));
          if (sid == -5.0) c += ink.rgb * 0.29;
        }

        // Weather-aware exponential fog matching WORLD_LIGHT
        float through = exp(-d * fogDensityScale * (0.014 + 0.005 * skyGlow + 0.000053 * d)) *
                        (1.0 - smoothstep(0.765 * fogLimit, fogLimit, d));
        float low = 1.0 - smoothstep(-0.035, 0.225, L.y);
        vec3 air = weatherAir + clearing * low * weatherClearingAir;
        c = c * through + air * (1.0 - through);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });

  // Load Poly Haven CC0 JPEGs asynchronously (zero bundle bloat)
  const loader = new T.TextureLoader();
  const bindTex = (file, uniformKey) => {
    loader.load(
      "./assets/kopeyka/" + file,
      (tex) => {
        if (disposed) {
          tex.dispose();
          return;
        }
        tex.wrapS = tex.wrapT = T.RepeatWrapping;
        tex.colorSpace = T.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        loadedTextures.push(tex);
        material.uniforms[uniformKey].value = tex;
      },
      undefined,
      () => {}
    );
  };
  bindTex("weathered_brown_planks.jpg", "pine");
  bindTex("rusty_metal_02.jpg", "iron");
  bindTex("concrete_floor_02.jpg", "stone");

  function create(k) {
    let lamp = [0, -500, 0];
    const rows = [];
    const base = k * 650;
    let seed = (k + 4321) * 137;
    const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;

    const tmpObj = new T.Object3D();
    function frame(s, off) {
      const X = roadX(s) + off;
      const Y = roadSurface(s, off).worldHeight;
      const A = -Math.atan(roadSlope(s));
      const co = Math.cos(A);
      const si = Math.sin(A);
      return (x, y, z, w, h, d, c, style = 0, tilt = 0, turn = 0) => {
        tmpObj.position.set(X + co * x + si * z, Y + y, -s - si * x + co * z);
        tmpObj.rotation.set(tilt, A + turn, 0, "YXZ");
        tmpObj.scale.set(w, h, d);
        tmpObj.updateMatrix();
        rows.push([tmpObj.matrix.clone(), c, style, lamp]);
      };
    }

    function sign(s, index) {
      const put = frame(s, 6.35 + outerWidening(s, 1));
      const round = index === 7;
      for (const x of round ? [0] : [-0.71, 0.71]) {
        const top = round ? 1.57 : 1.68;
        put(x, (top - 0.62) / 2, 0, 0.066, top + 0.62, 0.066, 0x737572);
      }
      put(0, 2, 0, round ? 0.86 : 2.55, round ? 0.86 : 0.64, 0.037, snow, -1 - index);
      if (!round) put(0, 2.348, 0, 2.56, 0.055, 0.086, snow);
    }

    sign(base + 27, k % 4);
    sign(base + 76, 7);

    // 7 Karelian wooden houses with lit windows, carved frames, curtains, porch lamps, and fences
    for (let j = 0; j < 7; j++) {
      const side = (j + k) % 2 ? 1 : -1;
      const s = base + 47 + j * 19;
      const off = side * (12 + rand() * 4 + outerWidening(s, side));
      const put = frame(s, off);
      const face = -side;
      const wall = [0x86614a, 0x59716c, 0x704532, 0x806c54, 0x777a76][Math.floor(rand() * 5)];
      const trim = [0x80999a, 0xcac0a2, 0x748681, 0x9aabac][j % 4];
      const angleLamp = -Math.atan(roadSlope(s));
      lamp = [
        roadX(s) + off + Math.sin(angleLamp) * 4.57,
        roadSurface(s, off).worldHeight + 2.25,
        -s + Math.cos(angleLamp) * 4.57
      ];
      const H = 3.12 + rand() * 0.65;
      const D = 2.82 + rand() * 0.82;
      const W = 3.38 + rand() * 0.48;
      const angle = 0.49 + rand() * 0.21;
      const rise = Math.tan(angle);
      const peak = H + D * rise;
      put(0, -2.015, 0, 2 * W - 0.07, 4.03, 2 * D - 0.07, wood);
      put(0, H / 2, 0, 2 * W, H, 2 * D, wall, 11);
      for (let i = 0; i < D * rise / 0.12; i++) {
        put(0, H + 0.05 + i * 0.12, 0, W * 2 - 0.016, 0.12, Math.max(0.06, 2 * D - i * 0.24 / rise), wall, 11);
      }
      for (const flank of [-1, 1]) {
        const span = D + 0.6;
        put(0, peak - rise * span / 2, flank * span / 2, W * 2 + 1.14, 0.2, span / Math.cos(angle), wood, 0, flank * angle);
        put(0, peak + 0.155 - rise * span / 2, flank * span / 2, W * 2 + 1.24, 0.19, span / Math.cos(angle) + 0.12, snow, 12, flank * angle);
        put(face * (W + 0.58), peak - 0.05 - rise * span / 2, flank * span / 2, 0.095, 0.19, span / Math.cos(angle), trim, 0, flank * angle);
        put(0, H - 0.6 * rise, flank * span, 2 * W + 1.19, 0.18, 0.09, trim);
        for (let i = -6; i <= 6; i += 2) {
          const X = i * 0.58;
          put(X, H - 0.47 * rise - 0.13, flank * (D + 0.3), 0.092, 0.14, 0.67, wood, 0, flank * angle);
          const length = 0.08 + rand() ** 3 * 0.4;
          put(X + rand() * 0.22, H - 0.6 * rise - length / 2, flank * (span + 0.05), 0.024, length, 0.021, 0xb8c9ca);
        }
        put(face * (W + 0.06), H / 2, flank * (D - 0.07), 0.19, H, 0.21, trim);
      }
      put(-1.57, peak - 0.55, 0.92, 0.59, 2.38, 0.62, 0x673d2c, 11);
      put(-1.57, peak + 0.65, 0.92, 0.75, 0.1, 0.76, snow, 12);
      put(-1.57, peak + 0.46, 0.92, 0.68, 0.09, 0.7, wood);

      function windowAt(x, z, rot, y, size, lit) {
        const sn = Math.sin(rot);
        const cs = Math.cos(rot);
        const part = (u, v, b, w, h, d, c, style = 0) => put(x + u * cs + b * sn, y + v, z + b * cs - u * sn, w * size, h * size, d, c, style, 0, rot);
        part(0, 0, 0.102, 1.02, 1.35, 0.17, lit ? 0xffbe73 : 0x344452, lit ? 1.18 + rand() * 0.66 : 15);
        for (const f of [-1, 1]) {
          part(f * 0.571, 0, 0.149, 0.143, 1.56, 0.15, trim);
          part(f * 0.607, 0, 0.239, 0.027, 1.56, 0.03, wood);
          if (size > 0.8 && j % 3 === 0) {
            part(f * 0.89, 0, 0.07, 0.45, 1.45, 0.09, 0x405953, 11);
            for (const n of [-1, 1]) part(f * 0.89, n * 0.46, 0.199, 0.39, 0.066, 0.05, wood);
          }
        }
        part(0, 0.74, 0.18, 1.39, 0.14, 0.18, trim);
        part(0, 0.84, 0.19, 1.49, 0.082, 0.26, snow, 12);
        part(0, -0.73, 0.14, 1.39, 0.14, 0.25, trim);
        part(0, -0.639, 0.235, 1.37, 0.071, 0.21, snow, 12);
      }

      for (let n = -1; n <= 1; n++) windowAt(face * W, n * 1.93, face * Math.PI / 2, 1.76, 0.94, n === 0 || rand() > 0.52);
      windowAt(W * face, 0, face * Math.PI / 2, H + 0.59, 0.57, j % 3 === 0);
      for (const n of [-1, 1]) windowAt(n * 1.99, D, 0, 1.69, 1, j === 0 || rand() > 0.49);
      put(0, 2.4, D + 0.35, 0.09, 0.3, 0.09, wood);
      put(0, 2.25, D + 0.35, 0.18, 0.16, 0.18, 0xffcb87, 5);
      put(0, 2.35, D + 0.35, 0.32, 0.045, 0.32, wood);
      put(0, 1.3, D + 0.04, 1.14, 2.22, 0.16, 0x442f22, 11);
      put(0, 1.77, D + 0.23, 0.61, 0.77, 0.055, 0xffad59, 1.27);
      put(0, 2.61, D + 0.64, 2.22, 0.15, 1.65, wood, 0, 0.14);
      put(0, 2.73, D + 0.64, 2.24, 0.125, 1.71, snow, 12, 0.14);
      for (const f of [-1, 1]) put(f * 0.91, 1.25, D + 1.17, 0.09, 2.43, 0.09, trim);
      for (let n = 0; n < 3; n++) put(0, -0.13 - n * 0.14, D + 0.6 + n * 0.32, 2.05, 0.89, 0.82, wood, 11);
      for (let i = -9; i <= 9; i++) {
        const at = s + i * 0.8;
        const fn = frame(at, side * (7.95 + outerWidening(at, side)));
        if (i >= 4 && i <= 6) continue;
        fn(0, 0.4, 0, 0.074, 1.35, 0.796, wood, 11);
        fn(0, 1.118, 0, 0.112, 0.12, 0.797, snow, 12);
        for (const y of [0.29, 0.88]) fn(0.05 * side, y, 0, 0.06, 0.073, 0.82, wood);
        if (i % 4 === 0) fn(0, 0.47, 0, 0.18, 1.62, 0.16, 0x574236);
      }
    }

    // Soviet gas station (АЗС) with А-76 & АИ-93 pumps, canopy lights, hoses, and operator booth
    lamp = [0, -500, 0];
    const azsS = base + 317;
    const putAzs = frame(azsS, 12 + outerWidening(azsS, 1));
    putAzs(0, -2.5, 0, 9.94, 5, 16.94, 0x464445, 14);
    putAzs(0, 0.055, 0, 9.97, 0.085, 17, 0xa9aeb2, 14);
    putAzs(6, -2.15, 0, 4.1, 3.7, 7, wood);
    for (let i = 0; i < 8; i++) putAzs(-5 - i * 0.17, -2.54 - i * 0.105, 0, 0.22, 5, 17, snow);
    for (const z of [-4, 4]) for (const x of [-3, 3]) putAzs(x, 2.166, z, 0.2, 4.138, 0.2, 0xa7a9a2, 10);
    putAzs(0, 4.51, 0, 9, 0.55, 13, 0x265473, 13);
    putAzs(0, 4.89, 0, 9.12, 0.21, 13.07, snow);
    putAzs(0, 4.54, 6.65, 3.35, 0.78, 0.08, snow, -5);
    for (const z of [-2, 2]) {
      putAzs(-1, 0.567, z, 1, 1.046, 0.71, 0xa72e18, 10);
      putAzs(-1, 1.54, z, 1.06, 0.9, 0.78, 0xcacbc1, z < 0 ? 16 : 17);
      putAzs(-1, 4.2, z, 3, 0.064, 0.13, 0xffefc6, 4);
      for (let i = 0; i < 16; i++) {
        const f = i * Math.PI / 15;
        putAzs(-1.6 - 0.42 * Math.sin(f), 1 - 0.76 * Math.cos(f), z, 0.072, 0.19, 0.076, 0x171719);
      }
    }
    putAzs(6, 1.4, 0, 4, 3.4, 7, 0x516464, 13);
    putAzs(6, 3.2, 0, 4.6, 0.27, 7.5, snow);
    putAzs(3.91, 1.85, 0, 0.16, 1.11, 4.5, 0xf5bd77, 1.4);

    const marker = frame(azsS - 26, 6.55 + outerWidening(azsS - 26, 1));
    marker(0, 0.71, 0, 0.1, 2.92, 0.1, wood);
    marker(0, 2.47, 0, 1.96, 0.6, 0.1, snow, -5);

    const batches = new Map();
    for (const row of rows) {
      const e = row[0].elements;
      const sx = Math.hypot(e[0], e[1], e[2]);
      const sy = Math.hypot(e[4], e[5], e[6]);
      const sz = Math.hypot(e[8], e[9], e[10]);
      const extent = Math.max(sx, sy, sz);
      const fine = row[2] === 0 && (extent < 0.7 || Math.min(sx, sy, sz) < 0.049);
      const z = Math.floor(-e[14] / 32) * 2 + Number(fine);
      if (!batches.has(z)) batches.set(z, []);
      batches.get(z).push(row);
    }

    const block = new T.Group();
    block.name = "Karelian village & Soviet AZS (PR #2 @GitPolyakoff)";
    for (const [bucket, list] of batches) {
      const geo = new T.BoxGeometry();
      const obj = new T.InstancedMesh(geo, material, list.length);
      geo.setAttribute("porch", new T.InstancedBufferAttribute(new Float32Array(list.flatMap((r) => r[3])), 3));
      geo.setAttribute("style", new T.InstancedBufferAttribute(new Float32Array(list.map((r) => r[2])), 1));
      list.forEach(([m, c], i) => {
        obj.setMatrixAt(i, m);
        obj.setColorAt(i, new T.Color(c));
      });
      obj.instanceMatrix.needsUpdate = true;
      if (obj.instanceColor) obj.instanceColor.needsUpdate = true;
      obj.userData.station = (Math.floor(bucket / 2) + 0.5) * 32;
      obj.userData.range = bucket % 2 ? 54 : 125;
      block.add(obj);
    }
    world.add(block);
    tiles.set(k, block);
  }

  function clearTiles() {
    for (const [, block] of tiles) {
      world.remove(block);
      block.children.forEach((o) => {
        o.geometry?.dispose?.();
        o.dispose?.();
      });
    }
    tiles.clear();
  }

  function update(s) {
    if (disposed) return;
    if (!enabled) {
      if (tiles.size) clearTiles();
      return;
    }
    const k = Math.max(0, Math.floor((s + 130) / 650));
    for (const [i, block] of tiles) {
      if (i !== k) {
        world.remove(block);
        block.children.forEach((o) => {
          o.geometry?.dispose?.();
          o.dispose?.();
        });
        tiles.delete(i);
      }
    }
    if (!tiles.has(k)) create(k);
    const cur = tiles.get(k);
    if (cur) {
      for (const o of cur.children) {
        o.visible = Math.abs(o.userData.station - s) < o.userData.range;
      }
    }
  }

  function setEnabled(on) {
    enabled = setKareliaEnabled(on);
    if (!enabled) clearTiles();
    return enabled;
  }

  function dispose() {
    disposed = true;
    clearTiles();
    boardMap.dispose();
    fallbackPine.dispose();
    fallbackIron.dispose();
    fallbackStone.dispose();
    for (const tx of loadedTextures) tx.dispose();
    material.dispose();
  }

  return {
    update,
    setEnabled,
    get enabled() {
      return enabled;
    },
    dispose
  };
}
