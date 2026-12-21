// Web Portal SDK adapter (standalone no-op + Playgama / Poki / CrazyGames / Yandex hooks)

export function createPortalAdapter() {
  let kind = "standalone";
  let sdk = null;

  if (typeof window !== "undefined") {
    if (window.bridge?.platform) {
      kind = "playgama";
      sdk = window.bridge;
    } else if (window.PokiSDK) {
      kind = "poki";
      sdk = window.PokiSDK;
    } else if (window.CrazyGames?.SDK) {
      kind = "crazygames";
      sdk = window.CrazyGames.SDK;
    } else if (window.YaGames) {
      kind = "yandex";
      sdk = window.YaGames;
    }
  }

  let playing = false;

  return {
    get platform() { return kind; },
    async init() {
      try {
        if (kind === "playgama" && sdk.initialize) await sdk.initialize();
        else if (kind === "poki" && sdk.init) await sdk.init();
        else if (kind === "crazygames" && sdk.init) await sdk.init();
      } catch (err) {
        console.warn("Portal SDK init skipped:", err);
      }
    },
    loadingFinished() {
      try {
        if (kind === "playgama") sdk.platform?.sendMessage?.("game_ready");
        else if (kind === "poki") sdk.gameLoadingFinished?.();
        else if (kind === "crazygames") sdk.game?.loadingStop?.();
      } catch {}
    },
    gameplayStart() {
      if (playing) return;
      playing = true;
      try {
        if (kind === "poki") sdk.gameplayStart?.();
        else if (kind === "crazygames") sdk.game?.gameplayStart?.();
      } catch {}
    },
    gameplayStop() {
      if (!playing) return;
      playing = false;
      try {
        if (kind === "poki") sdk.gameplayStop?.();
        else if (kind === "crazygames") sdk.game?.gameplayStop?.();
      } catch {}
    },
    happyTime() {
      try {
        if (kind === "poki") sdk.happyTime?.(0.75);
        else if (kind === "crazygames") sdk.game?.happytime?.();
      } catch {}
    }
  };
}
