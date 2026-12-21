// Distinct interior styling, procedural upholstery textures (Group B motorsport weave,
// Rallye 16V tartan plaid), steering wheel 12-o'clock markers, and horn-pad badges
// for the E30 / Ur-Quattro / Rallye 16V cockpit chassis.
// (VAZ-2101 "Kopeyka" uses its own full PR #2 interior in src/game/kopeykaCabin.js.)

export function makeQuattroWeaveTexture(T) {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext("2d");
  g.fillStyle = "#482125";
  g.fillRect(0, 0, 256, 256);
  // Subtle diagonal Group B tweed weave with muted charcoal and thin crimson threads
  for (let y = 0; y < 256; y += 8) {
    g.fillStyle = (y / 8) % 2 === 0 ? "rgba(22,18,22,0.55)" : "rgba(110,44,44,0.28)";
    g.fillRect(0, y, 256, 4);
  }
  for (let x = 0; x < 256; x += 16) {
    g.fillStyle = "rgba(18,16,20,0.42)";
    g.fillRect(x, 0, 6, 256);
    if (x % 64 === 0) {
      g.fillStyle = "rgba(210,58,42,0.34)";
      g.fillRect(x + 10, 0, 2, 256);
    }
  }
  g.strokeStyle = "rgba(255,210,195,0.08)";
  g.lineWidth = 1;
  for (let i = -256; i < 512; i += 8) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 256, 256);
    g.stroke();
  }
  const tex = new T.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function makeTartanPlaidTexture(T) {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const g = cv.getContext("2d");
  // Dark winter-night-calibrated GTI/Rallye tartan
  g.fillStyle = "#262f3d";
  g.fillRect(0, 0, 256, 256);
  const drawBands = (vertical) => {
    const put = (pos, size, color) => {
      g.fillStyle = color;
      if (vertical) g.fillRect(pos, 0, size, 256);
      else g.fillRect(0, pos, 256, size);
    };
    put(0, 56, "rgba(18,22,30,0.52)");
    put(128, 42, "rgba(38,54,76,0.45)");
    put(84, 8, "rgba(165,42,46,0.52)");
    put(98, 3, "rgba(205,216,232,0.42)");
    put(206, 6, "rgba(195,210,228,0.34)");
    put(218, 4, "rgba(165,42,46,0.42)");
    put(28, 2, "rgba(120,165,220,0.28)");
  };
  drawBands(false);
  drawBands(true);
  const tex = new T.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(2.5, 2.5);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function makeWheelBadgeTexture(T, kind) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const c = cv.getContext("2d");
  c.translate(128, 128);
  c.fillStyle = "#0b0c10";
  c.fillRect(-128, -128, 256, 256);
  c.strokeStyle = kind === "quattro" ? "#8c8e94" : "#89a3bd";
  c.lineWidth = 4;
  c.beginPath();
  c.arc(0, 0, 122, 0, Math.PI * 2);
  c.stroke();

  if (kind === "quattro") {
    // Classic motorsport four-ring emblem silhouette + crimson rally slash
    c.strokeStyle = "#d9dadd";
    c.lineWidth = 7;
    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.arc(-51 + i * 34, -12, 23, 0, Math.PI * 2);
      c.stroke();
    }
    c.fillStyle = "#e03224";
    c.beginPath();
    c.moveTo(-78, 48);
    c.lineTo(-56, 22);
    c.lineTo(-34, 22);
    c.lineTo(-56, 48);
    c.closePath();
    c.fill();
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "800 32px Arial, sans-serif";
    c.fillStyle = "#f2ece8";
    c.fillText("QUATTRO", 12, 36);
  } else {
    // Rallye 16V cobalt/silver roundel
    c.fillStyle = "#183e7a";
    c.beginPath();
    c.arc(0, 0, 108, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#32b7ff";
    c.fillRect(-98, 26, 196, 8);
    c.fillStyle = "#e03a3e";
    c.fillRect(-98, 38, 196, 6);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "900 72px Arial, sans-serif";
    c.fillStyle = "#eef6ff";
    c.fillText("16V", 0, -14);
    c.font = "700 28px Arial, sans-serif";
    c.fillStyle = "#c9e4ff";
    c.fillText("RALLYE", 0, 68);
  }
  const tex = new T.CanvasTexture(cv);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createCabinStyleController(T, refs) {
  const {
    vinyl,
    cushion,
    doorSkin,
    soft,
    trim,
    silver,
    dashAccentMesh,
    wheelRoot,
    clusterRoom
  } = refs;

  let quattroTex = null;
  let tartanTex = null;
  const baseCushionColor = cushion.color.clone();
  const baseDoorColor = doorSkin.color.clone();

  function getPatternTex(pattern) {
    if (pattern === "quattro") {
      if (!quattroTex) quattroTex = makeQuattroWeaveTexture(T);
      return quattroTex;
    }
    if (pattern === "tartan") {
      if (!tartanTex) tartanTex = makeTartanPlaidTexture(T);
      return tartanTex;
    }
    return null;
  }

  function apply(vehicle) {
    const s = vehicle?.cabinStyle;
    if (!s) return;

    vinyl.color.setHex(s.vinyl);
    vinyl.roughness = s.vinylRough;
    vinyl.needsUpdate = true;

    soft.color.setHex(s.soft);
    soft.roughness = s.softRough;

    trim.color.setHex(s.trim);
    trim.roughness = s.trimRough;
    trim.metalness = s.trimMetal;

    silver.color.setHex(s.silver);
    silver.roughness = s.silverRough;
    silver.metalness = s.silverMetal;

    const pat = getPatternTex(s.pattern);
    if (pat) {
      cushion.map = pat;
      cushion.color.setHex(0xffffff);
      cushion.roughness = s.cushionRough;
      doorSkin.map = pat;
      doorSkin.color.setHex(0xd8d8dc);
      doorSkin.roughness = s.doorRough;
    } else {
      cushion.map = null;
      cushion.color.copy(baseCushionColor).setHex(s.cushion);
      cushion.roughness = s.cushionRough;
      doorSkin.map = null;
      doorSkin.color.copy(baseDoorColor).setHex(s.doorSkin);
      doorSkin.roughness = s.doorRough;
    }
    cushion.needsUpdate = true;
    doorSkin.needsUpdate = true;

    if (dashAccentMesh) {
      dashAccentMesh.visible = s.dashAccent != null;
      if (s.dashAccent != null) {
        dashAccentMesh.material.color.setHex(s.dashAccent);
        dashAccentMesh.material.emissive.setHex(s.dashAccent);
      }
    }

    if (wheelRoot) {
      wheelRoot.traverse((o) => {
        if (!o.isMesh) return;
        const m = o.material;
        if (m?.userData?.cabinRole === "wheelRim") {
          m.color.setHex(s.wheelRim);
          m.roughness = s.wheelRimRough;
        } else if (m?.userData?.cabinRole === "wheelPad") {
          m.color.setHex(s.wheelPad);
        } else if (o.userData?.isRallyStripe) {
          o.visible = s.rallyStripe != null;
          if (s.rallyStripe != null) {
            m.color.setHex(s.rallyStripe);
            m.emissive.setHex(s.rallyStripe);
          }
        } else if (o.userData?.badgeFor) {
          o.visible = o.userData.badgeFor === s.badge;
        }
      });
    }

    const cg = s.clusterGlow;
    const nt = vehicle.needleTint;
    clusterRoom?.traverse?.((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      if (m?.userData?.isClusterBacklight && cg) {
        m.color.setRGB(cg[0], cg[1], cg[2]);
      } else if (m?.userData?.isClusterNeedle && nt) {
        m.color.setRGB(nt[0], nt[1], nt[2]);
      }
    });
  }

  function dispose() {
    cushion.map = null;
    doorSkin.map = null;
    if (quattroTex) {
      quattroTex.dispose();
      quattroTex = null;
    }
    if (tartanTex) {
      tartanTex.dispose();
      tartanTex = null;
    }
  }

  return { apply, dispose };
}
