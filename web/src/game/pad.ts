/**
 * Game controllers (Gamepad API, "standard" mapping: Xbox / PlayStation / most Android pads).
 * The pad is turned into the keyboard events the rest of the game already understands, so menus, the
 * fight, the pause menu and the Secret Commit panel all work with it without knowing it exists.
 *
 *   fight:  D-pad / left stick move · ↓ or LT block · X jab · Y cross · A kick · B uppercut
 *           LB / RB powers · RT Secret Commit · START pause
 *   street: D-pad / stick walk · A interact · X dig · Y relics · B / START leave (AFTER DARK)
 *   menus:  D-pad / stick move the cursor · A confirm · B back · START confirm · X / Y / B pick a
 *           Secret Commit style (J / K / L) while that panel is open
 */
type Ctx = "fight" | "ui" | "street";

const FIGHT: Record<number, string> = { 2: "KeyJ", 3: "KeyK", 0: "KeyL", 1: "KeyU", 4: "KeyI", 5: "KeyO", 7: "Space", 6: "ArrowDown", 9: "Escape", 8: "Escape" };
const STREET: Record<number, string> = { 0: "KeyE", 2: "KeyF", 3: "KeyB", 1: "Escape", 9: "Escape", 8: "Escape" };
const UI: Record<number, string> = { 0: "Enter", 1: "Escape", 9: "Enter", 8: "Escape", 2: "KeyJ", 3: "KeyK", 5: "KeyL" };

export class Pad {
  context: () => Ctx = () => "ui";
  onActive?: () => void;
  onConnect?: (name: string) => void;
  private held = new Map<string, number>(); // code → time of last (re)press
  private ctx: Ctx = "ui";
  private any = false;

  constructor() {
    window.addEventListener("gamepadconnected", (e) => this.onConnect?.((e as GamepadEvent).gamepad.id.replace(/\(.*\)/, "").trim()));
  }

  poll(now: number) {
    const pads = navigator.getGamepads?.();
    if (!pads) return;
    let gp: Gamepad | null = null;
    for (const p of pads)
      if (p && p.connected) {
        gp = p;
        break;
      }
    if (!gp) {
      if (this.held.size) this.releaseAll();
      return;
    }
    const ctx = this.context();
    if (ctx !== this.ctx) {
      this.releaseAll();
      this.ctx = ctx;
    }
    const want = new Set<string>();
    const b = (i: number) => !!gp!.buttons[i]?.pressed || (gp!.buttons[i]?.value ?? 0) > 0.5;
    const ax = gp.axes[0] ?? 0,
      ay = gp.axes[1] ?? 0;
    if (b(14) || ax < -0.5) want.add("ArrowLeft");
    if (b(15) || ax > 0.5) want.add("ArrowRight");
    if (b(13) || ay > 0.55) want.add("ArrowDown");
    if (b(12) || ay < -0.55) want.add("ArrowUp");
    const map = ctx === "fight" ? FIGHT : ctx === "street" ? STREET : UI;
    for (const k in map) if (b(Number(k))) want.add(map[k]);
    // in a fight, up is the jump key (W), so the D-pad never drives the Secret Commit bet by accident
    if (ctx === "fight" && want.delete("ArrowUp")) want.add("KeyW");

    if (want.size && !this.any) this.onActive?.();
    this.any = want.size > 0;
    for (const code of want) {
      const t = this.held.get(code);
      if (t === undefined) {
        this.held.set(code, now + 380);
        fire("keydown", code, false);
      } else if (ctx === "ui" && code.startsWith("Arrow") && now >= t) {
        // menu auto-repeat while the D-pad is held
        this.held.set(code, now + 110);
        fire("keydown", code, true);
      }
    }
    for (const code of [...this.held.keys()])
      if (!want.has(code)) {
        this.held.delete(code);
        fire("keyup", code, false);
      }
  }

  private releaseAll() {
    for (const code of this.held.keys()) fire("keyup", code, false);
    this.held.clear();
  }

  /** a short rumble on hits, where supported */
  rumble(strong: number, ms = 120) {
    const pads = navigator.getGamepads?.();
    const gp = pads && [...pads].find((p) => p && p.connected);
    const act = (gp as any)?.vibrationActuator;
    act?.playEffect?.("dual-rumble", { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.6 }).catch(() => undefined);
  }
}

function fire(type: "keydown" | "keyup", code: string, repeat: boolean) {
  const key = code === "Space" ? " " : code.startsWith("Key") ? code.slice(3).toLowerCase() : code;
  const ev = new KeyboardEvent(type, { code, key, repeat, bubbles: true, cancelable: true });
  (ev as any).synthetic = true;
  window.dispatchEvent(ev);
}
