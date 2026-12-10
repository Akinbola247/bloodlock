import { ICON } from "./icons";
/**
 * Arcade-style menu navigation: one focus cursor that moves between the visible controls of the top
 * layer with arrows / WASD / a gamepad D-pad, Enter / Space confirms, Esc / Backspace goes back.
 * Mouse hover and touch move the same cursor, so every input device sees the same highlight.
 *
 * A *layer* is a container that owns input while it is on top: the current menu screen, a modal, the
 * pause menu, the Secret Commit panel. Layers stack; the top one gets the keys and its onBack runs on Esc.
 */
export type Device = "kb" | "pad" | "touch";

export interface Layer {
  root: HTMLElement;
  onBack?: () => void;
  /** element to focus when the layer opens (selector or element) */
  first?: string | HTMLElement;
  /** remembered focus, restored when the layer is shown again */
  last?: HTMLElement | null;
  /** hint chips shown in the bottom bar */
  hints?: [string, string][];
}

const FOCUSABLE = "button:not(:disabled), [data-nav], input:not(:disabled)";

export class Nav {
  private layers: Layer[] = [];
  focused: HTMLElement | null = null;
  device: Device = matchMedia("(pointer: coarse)").matches ? "touch" : "kb";
  /** while false (a fight is running), the keys belong to the game */
  enabled = () => true;
  onMove?: () => void;
  onOk?: () => void;
  onBackSound?: () => void;
  onDevice?: (d: Device) => void;
  private hintEl = document.getElementById("hints")!;

  constructor() {
    window.addEventListener("keydown", (e) => this.key(e), true);
    window.addEventListener(
      "pointerdown",
      (e) => {
        this.setDevice(e.pointerType === "touch" || e.pointerType === "pen" ? "touch" : "kb");
      },
      true,
    );
    // mouse hover drives the same cursor (touch does not: a tap is a click)
    document.addEventListener(
      "pointerover",
      (e) => {
        if (e.pointerType !== "mouse") return;
        const el = (e.target as HTMLElement).closest<HTMLElement>(FOCUSABLE);
        const top = this.top();
        if (el && top && top.root.contains(el) && el !== this.focused) this.focus(el, false);
      },
      true,
    );
    this.setDevice(this.device, true);
  }

  setDevice(d: Device, force = false) {
    if (d === this.device && !force) return;
    this.device = d;
    document.body.dataset.dev = d;
    this.renderHints();
    this.onDevice?.(d);
  }

  top(): Layer | undefined {
    return this.layers[this.layers.length - 1];
  }

  /** open a layer on top (or bring an existing one back to the top) */
  push(layer: Layer) {
    const cur = this.top();
    if (cur) cur.last = this.focused;
    this.layers = this.layers.filter((l) => l.root !== layer.root);
    this.layers.push(layer);
    this.enter(layer);
  }

  /** replace the top layer (screen → screen inside the menu) */
  replace(layer: Layer) {
    const cur = this.layers.pop();
    if (cur) cur.last = this.focused;
    this.layers = this.layers.filter((l) => l.root !== layer.root);
    this.layers.push(layer);
    this.enter(layer);
  }

  pop(root: HTMLElement) {
    const i = this.layers.findIndex((l) => l.root === root);
    if (i < 0) return;
    this.layers.splice(i, 1);
    const t = this.top();
    if (t) this.enter(t, true);
    else this.blur();
  }

  clear() {
    this.layers = [];
    this.blur();
    this.renderHints();
  }

  private enter(l: Layer, restore = false) {
    this.renderHints();
    // wait a frame so the layer is laid out (display toggled in the same task)
    requestAnimationFrame(() => {
      if (this.top() !== l) return;
      let el: HTMLElement | null = null;
      if (restore && l.last && l.root.contains(l.last) && visible(l.last)) el = l.last;
      if (!el && l.first) el = typeof l.first === "string" ? l.root.querySelector<HTMLElement>(l.first) : l.first;
      if (el && !visible(el)) el = null;
      el ??= this.items(l.root)[0] ?? null;
      if (el) this.focus(el, false);
      else this.blur();
    });
  }

  items(root: HTMLElement) {
    return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => visible(el) && !el.closest("[data-nonav]"));
  }

  focus(el: HTMLElement, sound = true) {
    if (this.focused === el) return;
    this.focused?.classList.remove("foc");
    this.focused = el;
    el.classList.add("foc");
    if (el.tagName === "INPUT") el.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    el.dispatchEvent(new CustomEvent("navfocus", { bubbles: true }));
    if (sound) this.onMove?.();
  }

  blur() {
    this.focused?.classList.remove("foc");
    this.focused = null;
  }

  /** re-run focus after a layer's contents were re-rendered */
  refresh(prefer?: HTMLElement | string | null) {
    const t = this.top();
    if (!t) return;
    let el = typeof prefer === "string" ? t.root.querySelector<HTMLElement>(prefer) : prefer;
    if (el && !visible(el)) el = null;
    if (!el && this.focused && t.root.contains(this.focused) && visible(this.focused)) el = this.focused;
    el ??= this.items(t.root)[0] ?? null;
    if (el) {
      this.focused?.classList.remove("foc");
      this.focused = null;
      this.focus(el, false);
    }
  }

  setHints(root: HTMLElement, hints: [string, string][]) {
    const l = this.layers.find((x) => x.root === root);
    if (l) l.hints = hints;
    this.renderHints();
  }

  renderHints() {
    const l = this.top();
    const hints = l?.hints ?? (l?.onBack ? [["ok", "SELECT"], ["back", "BACK"]] : [["ok", "SELECT"]]);
    if (!l || this.device === "touch") {
      this.hintEl.innerHTML = "";
      return;
    }
    this.hintEl.innerHTML = hints.map(([k, label]) => `<span>${glyph(k, this.device)}${label}</span>`).join("");
  }

  private key(e: KeyboardEvent) {
    if (!(e as any).synthetic && this.device !== "kb") this.setDevice("kb");
    if (!this.enabled()) return;
    const l = this.top();
    if (!l) return;
    const t = e.target as HTMLElement;
    const inInput = t?.tagName === "INPUT";
    const code = e.code;
    const dir =
      code === "ArrowUp" || (!inInput && code === "KeyW")
        ? "up"
        : code === "ArrowDown" || (!inInput && code === "KeyS")
          ? "down"
          : code === "ArrowLeft" || (!inInput && code === "KeyA")
            ? "left"
            : code === "ArrowRight" || (!inInput && code === "KeyD")
              ? "right"
              : null;
    if (dir) {
      if (inInput && (dir === "left" || dir === "right")) return; // caret
      e.preventDefault();
      e.stopImmediatePropagation();
      const f = this.focused;
      if (f && f.hasAttribute("data-cycle") && (dir === "left" || dir === "right")) {
        f.dispatchEvent(new CustomEvent("cycle", { detail: dir === "left" ? -1 : 1 }));
        this.onMove?.();
        return;
      }
      // long text panels scroll with ↑ ↓ until they hit an end, then the cursor moves on
      if (f && f.hasAttribute("data-scroll") && (dir === "up" || dir === "down")) {
        const before = f.scrollTop;
        f.scrollBy({ top: dir === "down" ? 90 : -90 });
        if (f.scrollTop !== before) return;
      }
      this.move(dir);
      return;
    }
    if (code === "Enter" || code === "NumpadEnter" || (code === "Space" && !inInput)) {
      const f = this.focused;
      if (!f || !l.root.contains(f)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (f.tagName === "INPUT") {
        const go = f.dataset.enter ? l.root.querySelector<HTMLElement>(f.dataset.enter) : null;
        go?.click();
        return;
      }
      this.onOk?.();
      f.click();
      return;
    }
    if (code === "Escape" || (code === "Backspace" && !inInput)) {
      if (!l.onBack) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      this.onBackSound?.();
      l.onBack();
    }
  }

  move(dir: "up" | "down" | "left" | "right") {
    const l = this.top();
    if (!l) return;
    const items = this.items(l.root);
    if (!items.length) return;
    const cur = this.focused && items.includes(this.focused) ? this.focused : null;
    if (!cur) return this.focus(items[0]);
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2,
      ay = a.top + a.height / 2;
    let best: HTMLElement | null = null,
      bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2,
        by = b.top + b.height / 2;
      const dx = bx - ax,
        dy = by - ay;
      let main: number, side: number;
      if (dir === "up") (main = -dy), (side = Math.abs(dx));
      else if (dir === "down") (main = dy), (side = Math.abs(dx));
      else if (dir === "left") (main = -dx), (side = Math.abs(dy));
      else (main = dx), (side = Math.abs(dy));
      // must actually lie in that direction (edges, not centres, so wide rows still work)
      // (skewed tiles have overlapping boxes, so centres that are clearly further that way also count)
      const edge =
        dir === "up" ? b.bottom <= a.top + 4 : dir === "down" ? b.top >= a.bottom - 4 : dir === "left" ? b.right <= a.left + 4 : b.left >= a.right - 4;
      const centre = main > 12 && main >= side * 0.5;
      if (!(edge || centre) || main <= 0) continue;
      const score = main + side * 2.2;
      if (score < bestScore) (bestScore = score), (best = el);
    }
    // wrap vertical lists (arcade menus loop)
    if (!best && (dir === "up" || dir === "down")) {
      const col = items.filter((el) => {
        const b = el.getBoundingClientRect();
        return Math.abs(b.left + b.width / 2 - ax) < Math.max(a.width, b.width) / 2;
      });
      if (col.length > 1) {
        col.sort((p, q) => p.getBoundingClientRect().top - q.getBoundingClientRect().top);
        best = dir === "down" ? col[0] : col[col.length - 1];
        if (best === cur) best = null;
      }
    }
    if (best) this.focus(best);
  }
}

function visible(el: HTMLElement) {
  if (!el.isConnected) return false;
  if (el.getClientRects().length === 0) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.pointerEvents !== "none";
}

/** the button glyph for a logical action on the current device */
export function glyph(k: string, d: Device) {
  const lr = ICON.left + ICON.right,
    ud = ICON.up + ICON.down;
  const pad: Record<string, string> = { ok: "A", back: "B", x: "X", y: "Y", lr, ud, start: ICON.menu, lb: "LB", rb: "RB" };
  const kb: Record<string, string> = { ok: "ENTER", back: "ESC", x: "J", y: "K", lr, ud, start: "ESC", lb: "I", rb: "O" };
  const t = d === "pad" ? pad[k] : kb[k];
  const cls = d === "pad" ? `g pad pad-${k}` : "g";
  return `<i class="${cls}">${t ?? k}</i>`;
}
