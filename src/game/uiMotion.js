// Shared smooth enter/exit transitions for overlays, settings menus, sub-tabs, and <dialog>s.

const panelTimers = new WeakMap();
const dialogTimers = new WeakMap();

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setPanelVisible(el, show, { duration = 220, onBeforeOpen = null, onHidden = null } = {}) {
  if (!el) return;
  const prev = panelTimers.get(el);
  if (prev) {
    clearTimeout(prev);
    panelTimers.delete(el);
  }
  el.classList.add("ui-anim");

  if (reducedMotion()) {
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
    const alreadyOpen = !el.hidden && el.dataset.ui === "open";
    el.hidden = false;
    el.inert = false;
    onBeforeOpen?.();
    if (!alreadyOpen) {
      if (el.dataset.ui !== "closing") el.dataset.ui = "closing";
      void el.offsetWidth;
      el.dataset.ui = "open";
    }
    return;
  }

  if (el.hidden) {
    el.removeAttribute("data-ui");
    el.inert = false;
    return;
  }

  if (el.dataset.ui === "closing") return;
  el.dataset.ui = "closing";
  el.inert = true;
  const timer = setTimeout(() => {
    panelTimers.delete(el);
    if (el.dataset.ui === "closing") {
      el.hidden = true;
      el.removeAttribute("data-ui");
      el.inert = false;
      onHidden?.();
    }
  }, duration);
  panelTimers.set(el, timer);
}

export function isPanelOpen(el) {
  return !!el && !el.hidden && el.dataset.ui !== "closing";
}

export function openDialogAnimated(dlg) {
  if (!dlg) return;
  const prev = dialogTimers.get(dlg);
  if (prev) {
    clearTimeout(prev);
    dialogTimers.delete(dlg);
  }
  dlg.classList.add("ui-dialog");
  dlg.inert = false;

  if (reducedMotion()) {
    dlg.removeAttribute("data-ui");
    if (!dlg.open) dlg.showModal();
    return;
  }

  const alreadyOpen = dlg.open && dlg.dataset.ui === "open";
  if (!dlg.open) dlg.showModal();
  if (!alreadyOpen) {
    dlg.dataset.ui = "closing";
    void dlg.offsetWidth;
    dlg.dataset.ui = "open";
  }
}

export function closeDialogAnimated(dlg, { duration = 200, onClosed = null } = {}) {
  if (!dlg) return;
  const prev = dialogTimers.get(dlg);
  if (prev) {
    clearTimeout(prev);
    dialogTimers.delete(dlg);
  }
  dlg.classList.add("ui-dialog");

  if (!dlg.open) {
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    onClosed?.();
    return;
  }

  if (reducedMotion()) {
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    dlg.close();
    onClosed?.();
    return;
  }

  if (dlg.dataset.ui === "closing") return;
  dlg.dataset.ui = "closing";
  dlg.inert = true;
  const timer = setTimeout(() => {
    dialogTimers.delete(dlg);
    if (dlg.dataset.ui === "closing" && dlg.open) {
      dlg.close();
    }
    dlg.removeAttribute("data-ui");
    dlg.inert = false;
    onClosed?.();
  }, duration);
  dialogTimers.set(dlg, timer);
}

export function isDialogActive(dlg) {
  return !!dlg && dlg.open && dlg.dataset.ui !== "closing";
}

export function playTabReveal(el, cls = "ui-tab-enter") {
  if (!el || el.hidden || reducedMotion()) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
