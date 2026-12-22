import { setPanelVisible } from "./uiMotion.js";

// Interactive Photo Mode reusing the live bokeh lens shader (`createMenuGlass`).
// Lets players freeze any moment, adjust camera angle / FOV / aperture blur /
// lens roll, hide UI, and export a clean PNG frame via a fresh synchronous render.

export function createPhotoMode({ get, onRenderFrame, onToggle }) {
  let open = false;
  let bokeh = 0;
  let roll = 0;
  let fovOffset = 0;
  let savedHud = true;

  const panel = document.createElement("aside");
  panel.id = "photoPanel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Фоторежим");
  panel.innerHTML = `
    <div class="photoHead">
      <strong>Фоторежим</strong>
      <button type="button" id="photoClose" class="dismiss" aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="m5 5 14 14m0-14L5 19"/></svg></button>
    </div>
    <p class="photoHint">Потяните экран, чтобы повернуть камеру</p>
    <label>Боке <output id="photoBokehVal">0%</output><input id="photoBokeh" type="range" min="0" max="100" step="1" value="0"></label>
    <label>Фокус (мм) <output id="photoFovVal">0</output><input id="photoFov" type="range" min="-8" max="20" step="1" value="0"></label>
    <label>Крен <output id="photoRollVal">0°</output><input id="photoRoll" type="range" min="-18" max="18" step="1" value="0"></label>
    <div class="photoActions">
      <button type="button" id="photoCapture" class="primary">Сохранить PNG</button>
      <button type="button" id="photoReset">Сброс</button>
    </div>
  `;

  function mount() {
    if (!panel.isConnected) document.body.append(panel);
    const b = panel.querySelector("#photoBokeh");
    const f = panel.querySelector("#photoFov");
    const r = panel.querySelector("#photoRoll");
    const bv = panel.querySelector("#photoBokehVal");
    const fv = panel.querySelector("#photoFovVal");
    const rv = panel.querySelector("#photoRollVal");

    const sync = () => {
      bv.textContent = `${bokeh}%`;
      fv.textContent = fovOffset >= 0 ? `+${fovOffset}` : `${fovOffset}`;
      rv.textContent = `${roll}°`;
      b.value = bokeh; f.value = fovOffset; r.value = roll;
      onRenderFrame?.(true);
    };
    b.oninput = () => { bokeh = +b.value; sync(); };
    f.oninput = () => { fovOffset = +f.value; sync(); };
    r.oninput = () => { roll = +r.value; sync(); };

    panel.querySelector("#photoReset").onclick = () => {
      bokeh = 0; fovOffset = 0; roll = 0;
      sync();
    };
    panel.querySelector("#photoClose").onclick = () => close();
    panel.querySelector("#photoCapture").onclick = () => capturePNG();
  }

  function capturePNG() {
    const canvas = document.querySelector("#stage canvas");
    if (!canvas) return;
    // Render one fresh frame synchronously since preserveDrawingBuffer is false!
    onRenderFrame?.(true);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `minus34-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }, "image/png");
  }

  function enter() {
    mount();
    if (open) return;
    open = true;
    document.body.classList.add("photoActive");
    savedHud = !(get("hud")?.hidden);
    setPanelVisible(panel, true, { duration: 220 });
    onToggle?.(true);
    onRenderFrame?.(true);
  }

  function close() {
    if (!open) return;
    open = false;
    setPanelVisible(panel, false, { duration: 200 });
    document.body.classList.remove("photoActive");
    onToggle?.(false, savedHud);
  }

  return {
    get open() { return open; },
    get bokeh() { return bokeh / 100; },
    get fovOffset() { return fovOffset; },
    get rollRad() { return roll * Math.PI / 180; },
    enter,
    close,
    capturePNG,
    dispose() {
      panel.remove();
    }
  };
}
