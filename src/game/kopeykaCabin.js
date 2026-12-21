// VAZ-2101 "Kopeyka" (1972) 3D interior cabin, thin bakelite steering wheel with chrome horn ring,
// wide horizontal speedometer with 6 spinning mechanical odometer drums, walnut dashboard,
// fluted cognac leatherette seats & door cards, quarter vent windows, chrome cranks, and long floor shifter.
//
// Adapted from PR #2 in imperatoranton/severny-les:
//   Author: @GitPolyakoff (Polyakoff)
//   PR:     https://github.com/imperatoranton/severny-les/pull/2
//   Commit: c5b247534d7db044a382c06a0e79c33f89ccfe95
//
// Walnut dashboard texture (wood_table_001.jpg) is a CC0 asset from Poly Haven:
//   https://polyhaven.com/a/wood_table_001

function makeFallbackWalnutTexture(T) {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 64;
  const g = cv.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, "#4f2c15");
  grad.addColorStop(0.5, "#6b3e1f");
  grad.addColorStop(1, "#3f2210");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 42; i++) {
    const y = (i / 42) * 64;
    g.fillStyle = i % 3 === 0 ? "rgba(28,14,5,0.28)" : "rgba(155,98,52,0.16)";
    g.fillRect(0, y, 256, 1 + (i % 2));
  }
  const tex = new T.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildKopeykaWheel(T, RoundedBoxGeometry, hub) {
  const root = new T.Group();
  root.name = "VAZ-2101 • bakelite steering wheel";
  hub.add(root);
  const bakelite = new T.MeshStandardMaterial({ color: 0x211d19, roughness: 0.29 });
  const bright = new T.MeshStandardMaterial({ color: 0xe8e5de, metalness: 0.88, roughness: 0.22 });
  function mesh(g, m, x = 0, y = 0, z = 0) {
    const o = new T.Mesh(g, m);
    root.add(o);
    o.position.set(x, y, z);
    return o;
  }
  mesh(new T.TorusGeometry(0.178, 0.0098, 28, 160), bakelite);
  function stripV(points, d, z, m) {
    const outline = new T.Shape();
    points.forEach(([x, y], i) => (i ? outline.lineTo(x, y) : outline.moveTo(x, y)));
    outline.closePath();
    return mesh(
      new T.ExtrudeGeometry(outline, {
        depth: d,
        bevelEnabled: true,
        bevelSegments: 4,
        bevelSize: 0.0016,
        bevelThickness: 0.0017,
        steps: 1
      }),
      m,
      0,
      0,
      z
    );
  }
  for (const k of [-1, 1]) {
    const pts = [
      [0.008, 0.012],
      [0.139, 0.004],
      [0.159, 0.006],
      [0.172, 0.013],
      [0.176, -0.019],
      [0.153, -0.014],
      [0.014, -0.023]
    ].map(([x, y]) => [k * x, y]);
    stripV(pts, 0.012, -0.007, bakelite);
  }
  const core = mesh(new T.CylinderGeometry(0.041, 0.045, 0.048, 64), bakelite, 0, -0.001, -0.008);
  core.rotation.x = Math.PI / 2;
  stripV(
    [
      [-0.105, 0.01],
      [0, 0.007],
      [0.105, 0.01],
      [0.099, -0.013],
      [0.032, -0.028],
      [0, -0.03],
      [-0.032, -0.028],
      [-0.099, -0.013]
    ],
    0.015,
    0.009,
    bakelite
  );
  mesh(new T.TorusGeometry(0.104, 0.00248, 14, 128), bright, 0, -0.011, 0.031);
  for (const k of [-1, 1]) {
    mesh(new RoundedBoxGeometry(0.012, 0.017, 0.024, 3, 0.002), bright, k * 0.104, -0.008, 0.017);
    mesh(new RoundedBoxGeometry(0.095, 0.008, 0.003, 2, 0.001), bright, k * 0.048, 0.002, 0.026).rotation.z = k * 0.036;
  }
  const cv = document.createElement("canvas");
  cv.width = 320;
  cv.height = 102;
  const g = cv.getContext("2d");
  g.fillStyle = "#c9c4af";
  g.fillRect(0, 0, 320, 102);
  g.fillStyle = "#540e16";
  g.font = "bold 92px Arial";
  g.fillText("В А З", 26, 84);
  const tx = new T.CanvasTexture(cv);
  tx.colorSpace = T.SRGBColorSpace;
  tx.anisotropy = 4;
  mesh(
    new T.PlaneGeometry(0.032, 0.01),
    new T.MeshStandardMaterial({ map: tx, roughness: 0.27, emissiveMap: tx, emissive: 0xaaaaaa }),
    0.071,
    0.003,
    0.028
  );
  return root;
}

export function buildKopeykaCluster(T, parent, getMileage) {
  const cv = document.createElement("canvas");
  cv.width = 1536;
  cv.height = 540;
  const g = cv.getContext("2d");
  g.scale(2, 2);
  function rect(x, y, w, h, r, c) {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  }
  rect(0, 0, 768, 270, 28, "#a69b83");
  rect(5, 5, 758, 260, 25, "#141515");
  rect(14, 14, 740, 242, 22, "#39362b");
  rect(18, 18, 732, 234, 19, "#10130f");
  g.textAlign = "center";
  function text(s, x, y, size, c = "#f5e2ac") {
    g.font = "600 " + size + "px Arial";
    g.fillStyle = c;
    g.fillText(String(s), x, y);
  }
  function line(a, b, c, d, w, col = "#dfdac0") {
    g.beginPath();
    g.moveTo(a, b);
    g.lineTo(c, d);
    g.lineWidth = w;
    g.strokeStyle = col;
    g.stroke();
  }
  const bg = g.createLinearGradient(0, 12, 0, 260);
  bg.addColorStop(0, "#090908");
  bg.addColorStop(0.55, "#302b26");
  bg.addColorStop(1, "#0c0b09");
  rect(13, 13, 742, 244, 10, bg);
  for (let i = 0; i < 17; i++) {
    const f = (i - 8) / 8;
    const x = 384 + 225 * f;
    if (i % 2 === 0) text(i * 10, x, 69, 32, "#f3edda");
    line(384 + 158 * f, 108, 384 + (i % 2 ? 174 : 208) * f, i % 2 ? 94 : 77, i % 2 ? 1.8 : 3);
  }
  line(206, 110, 562, 110, 3);
  text("км/ч", 574, 133, 14);
  text("0   ½   4/4", 103, 96, 18);
  text("ВОДА", 665, 96, 18);
  for (const x of [103, 665]) {
    for (let n = -1; n <= 1; n++) line(x + n * 35, 105, x + n * 26, 121, 3);
  }
  line(693, 118, 702, 104, 10, "#b13f28");
  line(80, 144, 122, 105, 4);
  line(664, 144, 648, 105, 4);
  rect(295, 116, 178, 36, 4, "#080706");
  line(20, 152, 748, 152, 2, "#aca496");
  rect(18, 156, 732, 24, 2, "#11100f");
  const lamps = [
    ["(!)", "#6d1e12", "#100d09"],
    ["◄", "#612012", "#100d09"],
    ["+ −", "#581d12", "#100d09"],
    ["↔", "#235634", "#100d09"],
    ["≋", "#233928", "#100d09"],
    ["≡D", "#306e9d", "#b8e3ff"]
  ];
  [79, 174, 269, 499, 594, 689].forEach((x, i) => {
    rect(x - 32, 193, 64, 39, 3, "#070707");
    rect(x - 28, 197, 56, 31, 2, lamps[i][1]);
    text(lamps[i][0], x, 220, 21, lamps[i][2]);
  });

  const fall = g.createRadialGradient(384, 132, 22, 384, 145, 410);
  fall.addColorStop(0, "rgba(9,8,5,.06)");
  fall.addColorStop(0.8, "rgba(7,6,3,.29)");
  fall.addColorStop(1, "rgba(4,3,2,.72)");
  g.fillStyle = fall;
  g.fillRect(0, 0, 768, 270);

  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;

  const lens = new T.Mesh(
    new T.PlaneGeometry(0.317, 0.111),
    new T.MeshStandardMaterial({ color: 0x242617, transparent: true, opacity: 0.145, roughness: 0.12, metalness: 0.5, depthWrite: false })
  );
  lens.position.z = 0.011;
  parent.add(lens);

  const dial = new T.Mesh(new T.PlaneGeometry(0.319, 0.112), new T.MeshBasicMaterial({ map: tex }));
  dial.position.z = 0.006;
  parent.add(dial);

  const needle = new T.Group();
  parent.add(needle);
  needle.position.set(0, -0.011, 0.008);
  const needleMat = new T.MeshBasicMaterial({ color: 0xe28346 });
  needleMat.userData.isClusterNeedle = true;
  const tip = new T.Mesh(new T.BoxGeometry(0.00155, 0.063, 0.0005), needleMat);
  tip.position.y = 0.0315;
  needle.add(tip);

  const strip = document.createElement("canvas");
  strip.width = 128;
  strip.height = 1600;
  const ctx = strip.getContext("2d");
  ctx.fillStyle = "#10100e";
  ctx.fillRect(0, 0, 128, 1600);
  ctx.font = "bold 138px Arial";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff6da";
  for (let i = 0; i < 10; i++) ctx.fillText(String(i), 64, 129 + 160 * i);
  const digits = new T.CanvasTexture(strip);
  digits.wrapT = T.RepeatWrapping;
  digits.anisotropy = 4;

  const offsets = new Float32Array(6);
  const reels = new T.ShaderMaterial({
    uniforms: { digits: { value: digits }, positions: { value: offsets } },
    vertexShader: `varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D digits; uniform float positions[6]; varying vec2 v;
    void main() {
      float p = min(v.x * 6., 5.999), u = fract(p), y = 2. * v.y - 1.;
      float row = positions[int(p)] + .5 - y * (.47 + .042 * y * y);
      float mask = smoothstep(.0, .09, min(u, 1. - u));
      float digit = texture2D(digits, vec2(u, 1. - row * .1)).r;
      vec3 paint = p < 5. ? vec3(.008) + vec3(.91, .83, .62) * digit : mix(vec3(.78, .64, .41), vec3(.015), digit);
      gl_FragColor = vec4(paint * mask * (1. - .77 * pow(abs(y), 3.)), 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  });
  const meter = new T.Mesh(new T.PlaneGeometry(0.071, 0.0138), reels);
  meter.position.set(0, 0.0004, 0.00915);
  parent.add(meter);

  return (time, speed, rpm, meters = getMileage()) => {
    needle.rotation.z = 1.27 * (1 - Math.min(160, Math.abs(speed)) / 80);
    const m = Math.max(0, Number.isFinite(meters) ? meters : 0);
    for (let i = 0; i < 6; i++) {
      const unit = 100 * Math.pow(10, 5 - i);
      const distance = m % unit;
      const f = Math.max(0, 1 - (unit - distance) / (i === 5 ? 32 : 17));
      offsets[i] = Math.floor(m / unit) % 10 + f * f * (3 - 2 * f);
    }
  };
}

export function buildKopeykaInterior(ctx) {
  const {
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
    getMileage,
    onAssetReady
  } = ctx;

  let disposed = false;
  const c = cabin;
  const mat = (color, roughness = 0.44, metalness = 0.02, extras = {}) =>
    new T.MeshStandardMaterial({ color, roughness, metalness, ...extras });
  const finish = cabinFinish(T);
  const rubber = finish(mat(1184532, 0.734), [0.118, 0.088, 0.062, 0.16]);
  const black = mat(592137, 0.91);
  const trim = finish(mat(1775896, 0.546), [0.122, 0.087, 0.078, 0.247], [0.94, 0.76, 0]);
  const steel = finish(mat(3421236, 0.322, 0.53), [0.068, 0.022, 0.028, 0.157]);
  const cloth = mat(3157293, 0.89);
  const vinyl = finish(mat(2236704, 0.548, 0.02), [0.211, 0.245, 0.138, 0.275], [0.64, 0.55, 1], false, 0.186);
  const cushion = finish(mat(2434086, 0.54, 0.016), [0.236, 0.237, 0.16, 0.28], [0.93, 1, 0.51]);
  const soft = finish(mat(1841947, 0.626, 0.017), [0.184, 0.177, 0.146, 0.204], [0.6, 0.57, 0.72]);
  const alloy = finish(mat(0xd0cec6, 0.235, 0.83), [0.04, 0.015, 0.025, 0.06], [0.24, 0.15, 0.07]);
  const jet = finish(mat(0x272321, 0.34, 0.06), [0.083, 0.076, 0.045, 0.086]);
  const leather = finish(mat(0x995528, 0.47, 0.025), [0.22, 0.19, 0.14, 0.23], [0.81, 0.9, 0.45]);

  // Procedural fallback walnut texture so first frame looks authentic while wood_table_001.jpg streams in.
  const fallbackWalnut = makeFallbackWalnutTexture(T);
  const walnut = finish(
    mat(0xffedda, 0.32, 0.045, { map: fallbackWalnut, emissiveMap: fallbackWalnut, emissive: 0xb07c54 }),
    [0.046, 0.028, 0.064, 0.03]
  );
  new T.TextureLoader().load(
    "./assets/kopeyka/wood_table_001.jpg",
    (loaded) => {
      if (disposed) {
        loaded.dispose();
        return;
      }
      loaded.wrapS = loaded.wrapT = T.RepeatWrapping;
      loaded.minFilter = T.LinearMipmapLinearFilter;
      loaded.anisotropy = 4;
      loaded.colorSpace = T.SRGBColorSpace;
      loaded.repeat.set(1, 0.23);
      walnut.map = loaded;
      walnut.emissiveMap = loaded;
      walnut.needsUpdate = true;
      fallbackWalnut.dispose();
      onAssetReady?.();
    },
    undefined,
    (err) => {
      console.warn("Kopeyka walnut texture load failed, using procedural fallback:", err);
    }
  );

  function box(p, m, x, y, z, w2, h2, d, r = 2e-3, rx = 0, ry = 0, rz = 0) {
    const geo = r > 0 ? new RoundedBoxGeometry(w2, h2, d, r > 0.01 ? 3 : 1, r) : new T.BoxGeometry(w2, h2, d);
    const a = piece(p, geo, m, x, y, z);
    a.rotation.set(rx, ry, rz, "YXZ");
    return a;
  }
  function barrel(p, m, x, y, z, r, d, rx = PI / 2) {
    const a = piece(p, new T.CylinderGeometry(r, r, d, 48), m, x, y, z);
    a.rotation.x = rx;
    return a;
  }

  box(c, black, 0.326, 0.466, -0.937, 1.63, 0.69, 0.27, 5e-3);
  box(c, rubber, -0.417, 0.577, -0.924, 0.085, 0.648, 0.205);

  const dash = group(c);
  dash.name = "Moulded dashboard";
  box(dash, vinyl, 0.331, 0.86, -0.873, 1.56, 0.126, 0.363, 0.036);
  box(dash, black, 0.33, 0.717, -0.854, 1.55, 0.24, 0.286, 0.018);
  box(dash, walnut, 0.331, 0.743, -0.705, 1.542, 0.099, 0.048, 0.005);
  for (const y of [0.692, 0.793]) box(dash, alloy, 0.331, y, -0.674, 1.54, 0.004, 0.009, 0.001);
  for (const x of [0.2, 0.516, 0.947]) box(dash, alloy, x, 0.745, -0.677, 0.004, 0.098, 0.005, 0.001);
  for (const x of [0.216, 0.46, 0.694, 0.936]) box(dash, jet, x, 0.861, -0.696, 0.003, 0.073, 0.012, 0.001);
  // Ash tray & classic Soviet grille + heater sliders
  box(dash, alloy, 0.413, 0.743, -0.677, 0.143, 0.076, 0.01, 0.004);
  box(dash, jet, 0.413, 0.743, -0.67, 0.135, 0.067, 0.009, 0.004);
  box(dash, alloy, 0.266, 0.743, -0.675, 0.127, 0.072, 0.016, 0.004);
  box(dash, black, 0.266, 0.743, -0.664, 0.117, 0.058, 0.013);
  for (let i = -2; i <= 2; i++) box(dash, alloy, 0.266, 0.743 + i * 0.011, -0.655, 0.111, 0.003, 0.006, 0.001);
  for (const j of [-1, 1]) box(dash, jet, 0.266 + j * 0.019, 0.744 + j * 0.012, -0.643, 0.014, 0.017, 0.034, 0.003);
  for (let i = 0; i < 3; i++) box(dash, jet, -0.246 - i * 0.044, 0.746, -0.667, 0.035, 0.054, 0.022, 0.004, 0.16);
  // Round defroster vents
  for (const j of [-1, 1]) {
    const air = group(dash, 0.351 + j * 0.094, 0.923, -0.804);
    air.rotation.set(-1.51, 0, 0.6);
    barrel(air, jet, 0, 0, 0, 0.059, 0.009);
    piece(air, new T.TorusGeometry(0.056, 0.0024, 12, 48), trim, 0, 0, 0.005);
    for (let i = -5; i <= 5; i++) {
      box(air, trim, 0, i * 0.009, 0.007, 2 * Math.sqrt(0.00285 - 0.000081 * i * i), 0.003, 0.005, 0.001);
    }
    box(air, jet, 0, 0, 0.01, 0.013, 0.105, 0.007, 0.002);
  }

  // Wide horizontal VAZ-2101 cluster + spinning mechanical odometer
  const dials = group(dash, driverAxisX, 0.903, -0.688);
  dials.rotation.x = -0.215;
  box(dials, black, 0, 0, -0.045, 0.355, 0.154, 0.075, 0.025);
  const instrumentUpdate = buildKopeykaCluster(T, dials, getMileage);
  // Swept moulded instrument hood
  {
    const positions = [], indices = [], uvs = [], n = 84;
    const sections = [[-0.188, 1], [-0.161, 1], [-0.123, 1], [-0.081, 1], [-0.04, 1], [0, 1], [0.031, 1]];
    for (let j = 1; j <= 12; j++) {
      const a = (Math.PI * j) / 12;
      sections.push([0.031 + 0.0075 * Math.sin(a), 0.5 + 0.5 * Math.cos(a)]);
    }
    sections.push([0, 0], [-0.021, 0], [-0.047, 0], [-0.094, 0], [-0.188, 0]);
    sections.forEach(([z, r], i) => {
      const rear = Math.max(0, -z / 0.188);
      const w = 0.165 + 0.015 * r + 0.013 * rear;
      const crown = 0.072 + 0.015 * r - 0.044 * Math.pow(rear, 1.48);
      for (let j = 0; j <= n; j++) {
        const q = (j - n / 2) / (n / 2);
        const t = Math.abs(q);
        const corner = Math.PI * 0.5 * Math.min(1, Math.max(0, (t - 0.56) / 0.24));
        const center = Math.min(1, t / 0.56);
        const leg = Math.max(0, (t - 0.8) / 0.2);
        const radius = 0.019 + 0.011 * r;
        const x = Math.sign(q) * ((w - radius) * center + radius * Math.sin(corner) + leg * 0.005);
        const y = crown - 0.006 * center * center - radius * (1 - Math.cos(corner)) - leg * 0.132;
        const depth = z - (0.008 * t * t + 0.029 * leg) * Math.max(0, 1 + z / 0.188);
        positions.push(x, y, depth);
        uvs.push(j / n, i / (sections.length - 1));
        if (i && j) {
          const b = i * (n + 1) + j;
          indices.push(b - n - 2, b - 1, b, b - n - 2, b, b - n - 1);
        }
      }
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const hoodMat = finish(mat(0x211e1b, 0.49, 0.018, { side: T.DoubleSide }), [0.195, 0.17, 0.14, 0.204], [0.56, 0.34, 0.72]);
    const visor = new T.Mesh(geo, hoodMat);
    visor.name = "2101 • moulded instrument hood";
    dials.add(visor);
  }
  for (const k of [-1, 1]) {
    box(dials, alloy, 0, 0.057 * k, 0.009, 0.322, 0.003, 0.004, 0.001);
    box(dials, alloy, 0.16 * k, 0, 0.009, 0.003, 0.114, 0.004, 0.001);
  }

  // Steering column & thin bakelite wheel with chrome horn ring
  const hub = group(c, driverAxisX, 0.84, -0.485);
  hub.rotation.x = -0.35;
  barrel(hub, trim, 0, 0, -0.121, 0.066, 0.148);
  box(hub, soft, 0, -0.02, -0.159, 0.176, 0.122, 0.16, 0.029);
  for (const k of [-1, 1]) {
    line3(hub, [[k * 0.042, 0, -0.112], [k * 0.114, -6e-3, -0.084], [k * 0.198, 0.016, -0.078]], 7e-3, trim);
    box(hub, rubber, k * 0.202, 0.019, -0.079, 0.061, 0.021, 0.021, 8e-3, 0, 0, k * 0.22);
  }
  for (const side of [-1, 1]) {
    const leg = piece(c, new T.SphereGeometry(1, 28, 18), cloth, driverAxisX + side * 0.121, 0.523, -0.242);
    leg.scale.set(0.108, 0.105, 0.345);
    leg.rotation.x = 0.114;
    leg.rotation.y = -side * 0.106;
  }
  const rim = buildKopeykaWheel(T, RoundedBoxGeometry, hub);
  const moveHands = buildArms(T, c, {});

  // Floor tunnel & iconic long chrome VAZ-2101 shifter with accordion rubber boot
  box(c, rubber, 0.355, 0.389, -0.32, 0.25, 0.167, 0.96, 0.048);
  const shift = group(c, 0.37, 0.682, -0.41);
  const ivory = finish(mat(0x17130e, 0.2, 0.025), [0.095, 0.055, 0.08, 0.08], [0.6, 0.6, 0.4], true);
  function turnVaz(parent, profile, material) {
    const path = new T.SplineCurve(profile.map(([r, y]) => new T.Vector2(r, y)));
    return piece(parent, new T.LatheGeometry(path.getPoints(64), 48), material, 0, 0, 0);
  }
  turnVaz(shift, [[0.005, -0.186], [0.005, -0.13], [0.0052, -0.067], [0.006, -0.047], [0.007, -0.035]], alloy);
  turnVaz(shift, [[0.007, -0.046], [0.009, -0.043], [0.009, -0.035], [0.007, -0.032]], jet);
  turnVaz(
    shift,
    [
      [0.008, -0.036],
      [0.009, -0.032],
      [0.012, -0.025],
      [0.019, -0.017],
      [0.024, -0.007],
      [0.0247, 0.002],
      [0.022, 0.012],
      [0.015, 0.02],
      [0.008, 0.023],
      [0, 0.024]
    ],
    ivory
  );
  for (const yy of [-0.041, -0.037]) barrel(shift, alloy, 0, yy, 0, 0.0093, 0.0013, 0);
  turnVaz(
    c,
    [
      [0.077, 0.452],
      [0.077, 0.462],
      [0.061, 0.47],
      [0.067, 0.479],
      [0.046, 0.486],
      [0.052, 0.494],
      [0.031, 0.503],
      [0.039, 0.51],
      [0.021, 0.52],
      [0.023, 0.525],
      [0.01, 0.538]
    ],
    rubber
  ).position.set(0.37, 0, -0.41);

  // Handbrake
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
  for (const z of [-0.181, -0.185, -0.292, -0.303]) barrel(parkLever, trim, 0, 0, z, 0.019, 2e-3);
  barrel(parkLever, rubber, 0, 0, -0.309, 0.016, 9e-3);
  const parkButton = barrel(parkLever, steel, 0, 0, -0.319, 82e-4, 0.018);
  const parkTarget = V();

  // Cognac fluted door cards, chrome handles, window cranks, and quarter vent windows
  for (const k of [-1, 1]) {
    const xs = k < 0 ? -0.491 : 1.142;
    const door = group(c, xs, 0, 0);
    door.rotation.y = k < 0 ? PI / 2 : -PI / 2;
    const D = (m, x, y, z, w2, h2, d, r = 2e-3, ang = 0) => box(door, m, -k * x, y, z, w2, h2, d, r, 0, 0, -k * ang);
    D(leather, 0.13, 0.601, 0.008, 1.743, 0.619, 0.049, 0.008);
    D(jet, 0.17, 0.895, 0.028, 1.65, 0.043, 0.063, 0.009);
    D(alloy, 0.15, 0.84, 0.036, 1.62, 0.006, 0.009);
    D(alloy, 0.15, 0.526, 0.036, 1.62, 0.005, 0.009);
    for (let j = 0; j < 28; j++) D(leather, -0.491 + j * 0.048, 0.68, 0.031, 0.047, 0.262, 0.015, 0.007);
    D(jet, 0.194, 0.647, 0.062, 0.36, 0.046, 0.07, 0.012);
    for (const end of [0.041, 0.347]) D(alloy, end, 0.62, 0.053, 0.025, 0.069, 0.056, 0.006);
    D(alloy, 0.462, 0.779, 0.045, 0.112, 0.033, 0.016, 0.006);
    D(jet, 0.462, 0.779, 0.054, 0.099, 0.022, 0.013);
    D(alloy, 0.469, 0.778, 0.066, 0.074, 0.011, 0.012, 0.003, 0.15);
    barrel(door, alloy, -k * 0.539, 0.684, 0.049, 0.027, 0.025);
    D(alloy, 0.503, 0.657, 0.068, 0.096, 0.014, 0.014, 0.003, 0.64);
    barrel(door, jet, -k * 0.464, 0.628, 0.084, 0.016, 0.027);
    // Quarter vent divider bar & latch
    D(rubber, 0.477, 1.094, 0.019, 0.023, 0.386, 0.024, 0.004, -0.055);
    D(alloy, 0.477, 1.094, 0.033, 0.008, 0.386, 0.007, 0.002, -0.055);
    D(alloy, 0.505, 0.983, 0.049, 0.065, 0.012, 0.029, 0.003, 0.25);

    const railX = xs - k * 0.041;
    box(c, black, railX, 1.359, 0.039, 0.114, 0.103, 1.313, 0.023, -0.014);
    box(c, cloth, xs - k * 0.076, 1.338, 0.042, 0.098, 0.084, 1.328, 0.027, -0.012);
    box(c, rubber, xs - k * 0.05, 1.345, -0.595, 0.102, 0.079, 0.184, 0.023, -0.163);
    box(c, cloth, xs - k * 0.094, 1.341, -0.598, 0.117, 0.07, 0.185, 0.022, -0.16);
    const ptop = [xs - k * 0.076, 1.284, -0.639];
    const pbot = [xs - k * 0.015, 0.901, -1.082];
    const edge = [
      [xs - k * 0.028, 1.313, 0.69],
      [xs - k * 0.043, 1.313, -0.365],
      [xs - k * 0.06, 1.302, -0.549],
      ptop,
      [xs - k * 0.056, 1.207, -0.776],
      [xs - k * 0.017, 0.966, -1.044],
      pbot
    ];
    line3(c, edge, 0.0355, soft, 56, 20);
    line3(c, edge.map(([x, y, z]) => [x + k * 0.011, y - 0.029, z + 0.02]), 0.012, rubber, 56, 10);
    line3(c, edge.map(([x, y, z]) => [x + k * 0.021, y - 0.035, z + 0.031]), 5e-3, trim, 56, 8);
    const reveal = edge.map(([x, y, z]) => [x - k * 0.022, y + 0.023, z - 0.023]);
    reveal.push([xs - k * 0.037, 0.898, -1.099]);
    line3(c, reveal, 0.011, rubber, 64, 8);
    D(trim, -0.31, 1.12, -0.014, 0.083, 0.466, 0.069, 0.018);
    line3(c, edge.map(([x, y, z]) => [x + k * 0.011, y - 0.012, z + 0.013]), 0.027, soft, 56, 12);
    box(c, rubber, xs - k * 0.036, 0.8975, -1.066, 0.086, 0.045, 0.083, 0.015, -0.055, 0, k * 0.115).name =
      "A-pillar foot seal";
  }

  // Fluted cognac vinyl seats
  const driverSeat = group(c);
  for (const x of [0, 0.686]) {
    const seat = x === 0 ? driverSeat : c;
    box(seat, leather, x, 0.412, 0.035, 0.49, 0.15, 0.54, 0.035);
    box(seat, leather, x, 0.719, 0.26, 0.49, 0.58, 0.122, 0.043, 0.205);
    for (let j = -4; j <= 4; j++) {
      box(seat, leather, x + 0.049 * j, 0.477, 0.03, 0.048, 0.045, 0.47, 0.015);
      box(seat, leather, x + 0.049 * j, 0.731, 0.196, 0.048, 0.497, 0.034, 0.014, 0.205);
    }
  }

  box(c, black, 0.326, 1.396, 0.146, 1.682, 0.072, 1.792, 0.024, -0.016);
  box(c, cloth, 0.326, 1.382, 0.18, 1.609, 0.124, 1.808, 0.038, -0.014);
  fitHeader(c, cloth, trim, rubber, black);
  for (const x of [-0.072, 0.769]) box(c, soft, x, 1.308, -0.465, 0.566, 0.045, 0.291, 0.021, 0.11);
  box(c, rubber, 0.33, 0.275, -0.348, 1.63, 0.127, 1.466);
  box(c, leather, 0.32, 0.58, 0.681, 1.56, 0.505, 0.168, 0.03);
  for (const side of [-0.365, 1.05]) box(c, cloth, side, 1.064, 0.697, 0.16, 0.51, 0.19, 0.026, 0.13);
  box(c, soft, 0.32, 0.857, 0.635, 1.56, 0.07, 0.29, 0.031);

  // Chrome interior & door mirrors
  const mirrorTarget = trackRT(new T.WebGLRenderTarget(640, 208, { type: rtType }));
  const back = new T.PerspectiveCamera(43, 640 / 208, 0.15, 75);
  const mirror = group(c, 0.326, 1.237, -0.638);
  const normal = V(driverAxisX, 1.083, 0.14).sub(mirror.position).normalize().add(V(0, -0.08, 1).normalize()).normalize();
  mirror.rotation.set(-Math.asin(normal.y), Math.atan2(normal.x, normal.z), 0, "YXZ");
  const cabinOutline = mirrorOutline(0);
  mirrorMould(mirror, alloy, "Rear mirror • tapered back", cabinOutline, [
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
  mirrorMould(mirror, trim, "Rear mirror • glass retaining bead", cabinOutline, [
    [11, 137.7, 31.7],
    [13.35, 137.4, 31.5],
    [14, 136.8, 31.2],
    [14.2, 134, 28.5],
    [13.65, 133, 27.65],
    [11.65, 132.5, 27.4]
  ]);
  const rearMat = new T.MeshBasicMaterial({ map: mirrorTarget.texture, color: 12303806 });
  mirror.scale.set(0.86, 0.87, 1);
  mirrorFace(mirror, rearMat, cabinOutline, 0.012, 0);
  const socket = group(c, glassCentre, 0.943, -1.077);
  socket.rotation.x = paneTilt;
  barrel(socket, black, 0, 0.529, paneZ + 3e-3, 0.023, 7e-3);
  barrel(socket, trim, 0, 0.529, paneZ + 0.01, 0.019, 0.013);
  const base = V(0, 0.529, paneZ + 0.016).applyQuaternion(socket.quaternion).add(socket.position);
  const tip = V(0, 5e-3, -0.023).applyQuaternion(mirror.quaternion).add(mirror.position);
  const stem = line3(c, [base.toArray(), [0.326, 1.303, -0.691], [0.326, 1.284, -0.669], tip.toArray()], 0.0115, trim, 20, 14);
  stem.name = "Interior mirror • stalk";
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
    mirrorFoot(c, assembly, k, jet, rubber, alloy);
    m.scale.set(0.83, 0.94, 1);
    const contour2 = mirrorOutline(k);
    mirrorMould(m, alloy, "Door mirror • moulded cap", contour2, [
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
    mirrorMould(m, rubber, "Door mirror • rolled surround", contour2, [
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
    mirrorMould(m, black, "Door mirror • recessed seal", contour2, [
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
    const a = new T.DirectionalLight(16777215, 1);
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
  const weakMaps = lampsInside.map(() => ({ valid: false, source: new T.Vector4(), key: new T.Vector4(), position: V() }));
  function refreshWeak(i, L, lp, key, state, phase) {
    const saved = weakMaps[i];
    const age = state.t - saved.time;
    const behind = lp.z + state.s > 0;
    const weight = 1 - T.MathUtils.smoothstep(L.intensity, 0.015, behind ? 0.102 : 0.47);
    const limit = weight / 13;
    if (
      saved.valid &&
      saved.lamp === lp &&
      saved.source.equals(lp) &&
      saved.nearest === key &&
      saved.key.equals(key) &&
      age > 0 &&
      age < limit &&
      state.t > saved.last &&
      Math.abs(state.x - saved.x) < 1.9 &&
      Math.abs(state.s - saved.s) < 1.9 &&
      L.position.distanceToSquared(saved.position) < 0.035 &&
      Math.abs(rim.rotation.z - saved.rim) < 0.085 &&
      Math.abs(phase - saved.phase) < 0.048 &&
      !state.crashAge &&
      !state.polePower &&
      state.shift < 0 &&
      state.hbReach < 0.02
    ) {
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

  // Subtle ambient bounce, warm dash spill & icy window glints from PR #2 (@GitPolyakoff)
  const bounce = new T.HemisphereLight(0xb9cce6, 0x56372b, 0.27);
  room.add(bounce);
  const spill = new T.PointLight(0xffbf73, 0.022, 0.62, 2);
  spill.position.set(0.352, 0.774, -0.56);
  c.add(spill);
  const iceLight = new T.PointLight(0xc8dfff, 0.19, 1.52, 2);
  iceLight.position.set(-0.35, 1.18, -0.21);
  c.add(iceLight);

  const reflectionStrength = { value: 0.3 };
  const treatment = new Set();
  c.traverse((o) => {
    const m = o.material;
    if (!m?.isMeshStandardMaterial || treatment.has(m)) return;
    treatment.add(m);
    const old = m.onBeforeCompile;
    const key = m.customProgramCacheKey();
    m.customProgramCacheKey = () => key + "-ice-glints";
    m.onBeforeCompile = function (shader, r) {
      if (old) old.call(this, shader, r);
      shader.uniforms.windowFlux = reflectionStrength;
      shader.fragmentShader =
        "uniform float windowFlux;\n" +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
          vec3 eyeRay=normalize(vViewPosition);
          vec3 rayCab=inverseTransformDirection(reflect(-eyeRay,normal),viewMatrix);
          float facingCab=clamp(dot(normal,eyeRay),0.,1.);
          float grazing=pow(1.-facingCab,4.);
          float blurCab=.015+.22*roughnessFactor;
          float elevation=rayCab.y+.04;
          float slitCab=1.-smoothstep(.1,.12+blurCab,abs(elevation-.08));
          float paneCab=1.-smoothstep(.29,.32+blurCab,abs(elevation-.06));
          float pillarCab=smoothstep(.02,.07+blurCab,abs(abs(rayCab.x)-.63));
          vec3 skyCab=mix(vec3(.095,.12,.17),vec3(.39,.28,.16),.5+.5*rayCab.x);
          float glintCab=exp(-abs(elevation-.19)/blurCab);
          float stripeCab=(.04+.62*slitCab+.28*paneCab+1.3*glintCab)*pillarCab;
          outgoingLight+=skyCab*stripeCab*(.2+windowFlux)*(.035+.92*metalnessFactor+.38*grazing)*pow(1.-roughnessFactor*.85,2.);
          #include <opaque_fragment>`
        );
    };
  });

  skipDarkCabinLights(T, c);
  const warm = new T.Color(16756581);
  const cold = new T.Color(16185599);
  c.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = !o.userData.reflect && !o.material.transparent;
      o.receiveShadow = true;
    }
  });

  const gateX = (g2) => (g2 === 1 || g2 === 2 ? -0.028 : g2 === 5 || g2 === -1 ? 0.028 : 0);
  const gateZ = (g2) => (g2 === 0 ? 0 : g2 === 1 || g2 === 3 || g2 === 5 ? -0.023 : 0.023);
  const backAim = new T.Quaternion().setFromEuler(new T.Euler(-0.112, PI, 0, "YXZ"));
  const shellQ = new T.Quaternion();
  const toLocal = new T.Quaternion();
  const shellAxes = new T.Euler();
  const tmpLocal = V();
  const mirrorArm = V(0.35, 1.186, -0.663).sub(cockpitMassCentre);

  function poseDriver(state) {
    driverSeat.position.set(driverAxisX, 0.01 * driverCamera.y, -0.01 * driverCamera.forward);
    const { angle, gear, shift: progress } = state;
    const from = progress >= 0 ? state.fromGear ?? gear : gear;
    const to = progress >= 0 ? state.nextGear ?? gear : gear;
    const smooth = T.MathUtils.smoothstep;
    const dx = mix(gateX(from), gateX(to), smooth(progress, 0.446, 0.554));
    const dz = gateZ(from) * (1 - smooth(progress, 0.33, 0.447)) + gateZ(to) * smooth(progress, 0.553, 0.67);
    shift.position.set(0.37 + dx, 0.682 - (dx * dx + dz * dz) / 0.3, -0.41 + dz);
    shift.rotation.set(Math.atan2(dz, 0.15), 0, -Math.atan2(dx, 0.15));
    const raised = state.hbLift;
    parkLever.rotation.x = 0.229 + 0.623 * raised;
    parkButton.position.z = -0.319 + 6e-3 * state.hbReach;
    parkTarget.set(0, 1e-3, -0.251).applyQuaternion(parkLever.quaternion).add(parkMount.position);
    rim.rotation.z = rimFromGrip(angle);
    moveHands(progress, angle, hub, shift.position, state, parkTarget, parkLever.rotation.x);
  }

  const excludeMerge = [driverSeat, rim, ...moveHands.parts, parkLever, parkButton, shift, ...wipers, ...doorPivots.map((d) => d.pivot), mirror, dials, glassBase];
  mergeStaticCabinMeshes(T, c, excludeMerge);
  const setDepthBatches = buildCabinDepthBatches(c, lampsInside);

  function updateCar2(state, rear) {
    if (setDepthBatches) setDepthBatches(rear !== "full");
    const { t, s, x, sorted, body } = state;
    poseDriver(state);
    swing();
    instrumentUpdate(t, state.speed * 3.6, state.rpm, getMileage());
    const phase = bladePhase(t);
    for (let i = 0; i < 2; i++) wipers[i].rotation.z = bladeRest + sweepAngle[i] * phase;
    shellQ.setFromEuler(shellAxes.set(state.roadPitch + state.bodyPitch, -body, state.roadRoll + state.bodyRoll, "YXZ"));
    toLocal.copy(shellQ).invert();
    for (let i = 0; i < lampsInside.length; i++) {
      const L = lampsInside[i];
      const lp = sorted[i];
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
      L.intensity = (312 / (d * d + 6)) * (1 - T.MathUtils.smoothstep(d, 23, 37));
      if (detail.mobileDrive) L.intensity *= 1 - T.MathUtils.smoothstep(d, 28, 32);
      L.shadow.autoUpdate = L.intensity > 0 || !L.shadow.map;
      if (throttle) {
        if (L.intensity > 0 && L.intensity < lampsInside[0].intensity) {
          L.shadow.autoUpdate = refreshWeak(i, L, lp, sorted[0], state, phase);
        } else {
          weakMaps[i].valid = false;
        }
      }
    }
    const passing = 1 - Math.exp(-0.32 * lampsInside.reduce((v, l) => v + l.intensity, 0));
    const skyLift = Math.min(0.42, (lightUniforms.weatherMoon?.value || 0) * 0.22 + (lightUniforms.weatherDusk?.value || 0) * 0.34);
    reflectionStrength.value = 0.21 + passing * 0.91 + skyLift;
    iceLight.intensity = 0.088 + 0.21 * passing + skyLift * 0.28;
    bounce.intensity = 0.14 + 0.21 * passing + skyLift * 0.35;

    if (rear) {
      back.quaternion.multiplyQuaternions(shellQ, backAim);
      back.position.copy(mirrorArm).applyQuaternion(shellQ);
      back.position.x += x;
      back.position.y += cockpitMassCentre.y + 0.217 + state.ht + state.roadY;
      back.position.z -= s;
      const fog = lightUniforms.fogLimit.value;
      const samples = lightUniforms.fogSamples.value;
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
      pivot.position.set(home.x - k * (0.039 / 0.241) * rise, home.y + rise, home.z + (0.268 / 0.241) * rise);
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
  updateCar2.dispose = () => {
    disposed = true;
  };
  return updateCar2;
}
