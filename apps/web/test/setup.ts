// jsdom lacks these; motion and the tray measure with them.
if (typeof window !== "undefined") {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// jsdom has <dialog> but not showModal/close; the AffectUI dialog opens with them.
if (typeof window !== "undefined" && window.HTMLDialogElement && !window.HTMLDialogElement.prototype.showModal) {
  const proto = window.HTMLDialogElement.prototype;
  proto.show = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  proto.showModal = proto.show;
  proto.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}
