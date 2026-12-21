import "./styles/base.css";
import "./styles/north.css";
import "./styles/features.css";

import "./preboot.js";
import { initPioneer } from "./audio/pioneer.js";
import { createPortalAdapter } from "./game/portal.js";
import { mountDrive } from "./game/engine.js";

initPioneer();

const portal = createPortalAdapter();
portal.init().catch(() => {});

try {
  mountDrive(null, { portal });
} catch (err) {
  console.error("Failed to mount drive:", err);
  const load = document.getElementById("load");
  if (load && window.northLocale) {
    load.hidden = false;
    load.textContent = window.northLocale.tr(
      "Не удалось запустить 3D. Открой файл в Chrome с аппаратным ускорением WebGL 2."
    );
  }
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    if (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1") {
      navigator.serviceWorker.register("./sw.js").then((reg) => reg.update().catch(() => {})).catch(() => {});
    }
  });
}
