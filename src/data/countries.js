import { countryNames } from "./countryNames.js";
import flagAtlas from "./flags.json";

export { countryNames };

const atlasUrl = new URL("./assets/flags.webp", new URL("../", window.location.href)).href;
const sheetW = flagAtlas.cols * flagAtlas.tileW;
const sheetH = flagAtlas.rows * flagAtlas.tileH;

export function hasFlag(code) {
  return !!code && Object.hasOwn(flagAtlas.map, code);
}

export function applyFlagSprite(el, code, displayW = 24, displayH = 18) {
  const pos = flagAtlas.map[code];
  if (!pos) return false;
  const scaleX = displayW / flagAtlas.tileW;
  const scaleY = displayH / flagAtlas.tileH;
  el.style.display = "inline-block";
  el.style.width = `${displayW}px`;
  el.style.height = `${displayH}px`;
  el.style.borderRadius = "2px";
  el.style.flex = "0 0 auto";
  el.style.backgroundImage = `url("./assets/flags.webp")`;
  el.style.backgroundRepeat = "no-repeat";
  el.style.backgroundSize = `${(sheetW * scaleX).toFixed(2)}px ${(sheetH * scaleY).toFixed(2)}px`;
  el.style.backgroundPosition = `${(-pos[0] * displayW).toFixed(2)}px ${(-pos[1] * displayH).toFixed(2)}px`;
  el.dataset.atlas = atlasUrl;
  return true;
}
