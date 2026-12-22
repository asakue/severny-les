// Shared smooth enter/exit transitions for overlays, settings menus, sub-tabs, and <dialog>s.

const panelTimers = new WeakMap();
const panelRafs = new WeakMap();
const panelOpen = new WeakMap();
const dialogTimers = new WeakMap();
const dialogRafs = new WeakMap();
const dialogOpen = new WeakMap();

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function clearPanelAsync(el) {
  const timer = panelTimers.get(el);
  if (timer) {
    clearTimeout(timer);
    panelTimers.delete(el);
  }
  const raf = panelRafs.get(el);
  if (raf) {
    cancelAnimationFrame(raf);
    panelRafs.delete(el);
  }
}

function clearDialogAsync(dlg) {
  const timer = dialogTimers.get(dlg);
  if (timer) {
    clearTimeout(timer);
    dialogTimers.delete(dlg);
  }
  const raf = dialogRafs.get(dlg);
  if (raf) {
    cancelAnimationFrame(raf);
    dialogRafs.delete(dlg);
  }
}

export function setPanelVisible(el, show, { duration = 220, onBeforeOpen = null, onHidden = null } = {}) {
  if (!el) return;
  clearPanelAsync(el);
  el.classList.add("ui-anim");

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
    const alreadyOpen = !el.hidden && panelOpen.get(el) === true && el.dataset.ui === "open";
    panelOpen.set(el, true);
    el.hidden = false;
    el.inert = false;
    onBeforeOpen?.();
    if (!alreadyOpen) {
      if (el.dataset.ui !== "closing") el.dataset.ui = "closing";
      const raf = requestAnimationFrame(() => {
        panelRafs.delete(el);
        if (!el.hidden && panelOpen.get(el) === true) {
          void el.offsetWidth;
          el.dataset.ui = "open";
        }
      });
      panelRafs.set(el, raf);
    }
    return;
  }

  if (el.hidden) {
    panelOpen.set(el, false);
    el.removeAttribute("data-ui");
    el.inert = false;
    return;
  }

  if (panelOpen.get(el) === false && el.dataset.ui === "closing") return;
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

export function openDialogAnimated(dlg) {
  if (!dlg) return;
  clearDialogAsync(dlg);
  dlg.classList.add("ui-dialog");
  dlg.inert = false;

  if (reducedMotion()) {
    dialogOpen.set(dlg, true);
    dlg.removeAttribute("data-ui");
    if (!dlg.open) dlg.showModal();
    return;
  }

  const alreadyOpen = dlg.open && dialogOpen.get(dlg) === true && dlg.dataset.ui === "open";
  dialogOpen.set(dlg, true);
  if (!dlg.open) dlg.showModal();
  if (!alreadyOpen) {
    dlg.dataset.ui = "closing";
    const raf = requestAnimationFrame(() => {
      dialogRafs.delete(dlg);
      if (dlg.open && dialogOpen.get(dlg) === true) {
        void dlg.offsetWidth;
        dlg.dataset.ui = "open";
      }
    });
    dialogRafs.set(dlg, raf);
  }
}

export function closeDialogAnimated(dlg, { duration = 200, onClosed = null } = {}) {
  if (!dlg) return;
  clearDialogAsync(dlg);
  dlg.classList.add("ui-dialog");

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

  if (dialogOpen.get(dlg) === false && dlg.dataset.ui === "closing") return;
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
