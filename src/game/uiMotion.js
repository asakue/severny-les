// Shared smooth enter/exit transitions for overlays, settings menus, sub-tabs, and <dialog>s.

const panelTimers = new WeakMap();
const panelOpen = new WeakMap();
const panelAnimEnds = new WeakMap();
const dialogTimers = new WeakMap();
const dialogOpen = new WeakMap();
const dialogAnimEnds = new WeakMap();

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function clearPanelAsync(el) {
  const timer = panelTimers.get(el);
  if (timer) {
    clearTimeout(timer);
    panelTimers.delete(el);
  }
  const onEnd = panelAnimEnds.get(el);
  if (onEnd) {
    el.removeEventListener?.("animationend", onEnd);
    panelAnimEnds.delete(el);
  }
}

function clearDialogAsync(dlg) {
  const timer = dialogTimers.get(dlg);
  if (timer) {
    clearTimeout(timer);
    dialogTimers.delete(dlg);
  }
  const onEnd = dialogAnimEnds.get(dlg);
  if (onEnd) {
    dlg.removeEventListener?.("animationend", onEnd);
    dialogAnimEnds.delete(dlg);
  }
}

export function setPanelVisible(el, show, { duration = 220, onBeforeOpen = null, onHidden = null } = {}) {
  if (!el) return;
  el.classList.add("ui-anim");

  if (!show && !reducedMotion() && panelOpen.get(el) === false && el.dataset.ui === "closing" && panelTimers.has(el)) {
    return;
  }

  clearPanelAsync(el);

  if (reducedMotion()) {
    panelOpen.set(el, !!show);
    el.removeAttribute("data-ui");
    el.inert = false;
    if (show) {
      el.hidden = false;
      onBeforeOpen?.();
    } else {
      el.hidden = true;
      onHidden?.();
    }
    return;
  }

  if (show) {
    const alreadyVisible =
      !el.hidden && panelOpen.get(el) === true && (el.dataset.ui === "open" || el.dataset.ui === "entering");
    panelOpen.set(el, true);
    el.hidden = false;
    el.inert = false;
    onBeforeOpen?.();
    if (!alreadyVisible) {
      if (el.dataset.ui === "entering") {
        el.removeAttribute("data-ui");
        void el.offsetWidth;
      }
      el.dataset.ui = "entering";
      const finishEnter = () => {
        clearPanelAsync(el);
        if (!el.hidden && panelOpen.get(el) === true && el.dataset.ui === "entering") {
          el.dataset.ui = "open";
        }
      };
      const onEnd = (e) => {
        if (e.target === el) finishEnter();
      };
      panelAnimEnds.set(el, onEnd);
      el.addEventListener?.("animationend", onEnd);
      const timer = setTimeout(finishEnter, duration + 60);
      panelTimers.set(el, timer);
    }
    return;
  }

  if (el.hidden) {
    panelOpen.set(el, false);
    el.removeAttribute("data-ui");
    el.inert = false;
    return;
  }

  panelOpen.set(el, false);
  el.dataset.ui = "closing";
  el.inert = true;
  const timer = setTimeout(() => {
    panelTimers.delete(el);
    if (panelOpen.get(el) === false && el.dataset.ui === "closing") {
      el.hidden = true;
      el.removeAttribute("data-ui");
      el.inert = false;
      onHidden?.();
    }
  }, duration);
  panelTimers.set(el, timer);
}

export function isPanelOpen(el) {
  return !!el && !el.hidden && panelOpen.get(el) !== false && el.dataset.ui !== "closing";
}

export function openDialogAnimated(dlg, { duration = 220 } = {}) {
  if (!dlg) return;
  dlg.classList.add("ui-dialog");
  dlg.inert = false;
  clearDialogAsync(dlg);

  if (reducedMotion()) {
    dialogOpen.set(dlg, true);
    dlg.removeAttribute("data-ui");
    if (!dlg.open) dlg.showModal();
    return;
  }

  const alreadyVisible =
    dlg.open && dialogOpen.get(dlg) === true && (dlg.dataset.ui === "open" || dlg.dataset.ui === "entering");
  dialogOpen.set(dlg, true);
  if (!dlg.open) dlg.showModal();
  if (!alreadyVisible) {
    if (dlg.dataset.ui === "entering") {
      dlg.removeAttribute("data-ui");
      void dlg.offsetWidth;
    }
    dlg.dataset.ui = "entering";
    const finishEnter = () => {
      clearDialogAsync(dlg);
      if (dlg.open && dialogOpen.get(dlg) === true && dlg.dataset.ui === "entering") {
        dlg.dataset.ui = "open";
      }
    };
    const onEnd = (e) => {
      if (e.target === dlg) finishEnter();
    };
    dialogAnimEnds.set(dlg, onEnd);
    dlg.addEventListener?.("animationend", onEnd);
    const timer = setTimeout(finishEnter, duration + 60);
    dialogTimers.set(dlg, timer);
  }
}

export function closeDialogAnimated(dlg, { duration = 200, onClosed = null } = {}) {
  if (!dlg) return;
  dlg.classList.add("ui-dialog");

  if (!reducedMotion() && dialogOpen.get(dlg) === false && dlg.dataset.ui === "closing" && dialogTimers.has(dlg)) {
    return;
  }

  clearDialogAsync(dlg);

  if (!dlg.open) {
    dialogOpen.set(dlg, false);
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    onClosed?.();
    return;
  }

  if (reducedMotion()) {
    dialogOpen.set(dlg, false);
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    dlg.close();
    onClosed?.();
    return;
  }

  dialogOpen.set(dlg, false);
  dlg.dataset.ui = "closing";
  dlg.inert = true;
  const timer = setTimeout(() => {
    dialogTimers.delete(dlg);
    if (dialogOpen.get(dlg) === false && dlg.dataset.ui === "closing" && dlg.open) {
      dlg.close();
    }
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    onClosed?.();
  }, duration);
  dialogTimers.set(dlg, timer);
}

export function isDialogActive(dlg) {
  return !!dlg && dlg.open && dialogOpen.get(dlg) !== false && dlg.dataset.ui !== "closing";
}

export function playTabReveal(el, cls = "ui-tab-enter") {
  if (!el || el.hidden || reducedMotion()) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
