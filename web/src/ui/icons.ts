/**
 * The game's icon set: inline SVG on a 24-unit grid, drawn with currentColor so CSS tints them.
 * No emoji anywhere in the UI: they render differently on every OS and read as placeholder art.
 */
const svg = (body: string, cls = "") =>
  `<svg class="ico ico-${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  lock: svg(`<rect x="4.5" y="10.5" width="15" height="10.5" rx="1.5" fill="currentColor" stroke="none"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2.6" stroke="#0b0a0c" stroke-width="2.2"/>`, "lock"),
  unlock: svg(`<rect x="4.5" y="10.5" width="15" height="10.5" rx="1.5" fill="currentColor" stroke="none"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/>`, "unlock"),
  chain: svg(`<path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1"/><path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1"/>`, "chain"),
  check: svg(`<path d="M4.5 12.5l5 5L19.5 7"/>`, "check"),
  cross: svg(`<path d="M6 6l12 12M18 6L6 18"/>`, "cross"),
  sign: svg(`<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>`, "sign"),
  relay: svg(`<path d="M3 12h13"/><path d="M12 7l5 5-5 5"/><path d="M20 5v14"/>`, "relay"),
  warn: svg(`<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>`, "warn"),
  gas: svg(`<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16"/><path d="M3.5 21h13"/><path d="M8 7.5h4"/><path d="M15 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8.5L19 5.5"/>`, "gas"),
  key: svg(`<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16 7l2.5 2.5M14 9l2 2"/>`, "key"),
  wallet: svg(`<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M16 15h2"/><path d="M6 6l9-3 1.5 3"/>`, "wallet"),
  pad: svg(`<path d="M7 8h10a5 5 0 0 1 4.6 7l-.8 2a2.5 2.5 0 0 1-4.3.6L15 16H9l-1.5 1.6a2.5 2.5 0 0 1-4.3-.6l-.8-2A5 5 0 0 1 7 8z"/><path d="M8 11v3M6.5 12.5h3"/><path d="M16 11.5v.01M17.5 13.5v.01"/>`, "pad"),
  trophy: svg(`<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H4.5v1.5A3.5 3.5 0 0 0 8 10M16 5h3.5v1.5A3.5 3.5 0 0 1 16 10"/><path d="M12 13v4M8.5 20.5h7M10 17h4"/>`, "trophy"),
  clock: svg(`<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>`, "clock"),
  shield: svg(`<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>`, "shield"),
  eye: svg(`<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>`, "eye"),
  eyeoff: svg(`<path d="M3 3l18 18"/><path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.8 3.6M6.4 6.5A16.6 16.6 0 0 0 2.5 12S6 18.5 12 18.5a9.3 9.3 0 0 0 4.4-1.1"/>`, "eyeoff"),
  dice: svg(`<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="8.5" cy="8.5" r=".9" fill="currentColor"/><circle cx="15.5" cy="15.5" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="15.5" cy="8.5" r=".9" fill="currentColor"/><circle cx="8.5" cy="15.5" r=".9" fill="currentColor"/>`, "dice"),
  swords: svg(`<path d="M4 4l11 11M20 4L9 15"/><path d="M13.2 16.8l3.6-3.6M10.8 16.8l-3.6-3.6"/><path d="M15 15l4.5 4.5M9 15l-4.5 4.5"/>`, "swords"),
  send: svg(`<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>`, "send"),
  copy: svg(`<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>`, "copy"),
  share: svg(`<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>`, "share"),
  coin: svg(`<ellipse cx="12" cy="7" rx="7.5" ry="3.5"/><path d="M4.5 7v5c0 1.9 3.4 3.5 7.5 3.5s7.5-1.6 7.5-3.5V7"/><path d="M4.5 12v5c0 1.9 3.4 3.5 7.5 3.5s7.5-1.6 7.5-3.5v-5"/>`, "coin"),
  bolt: svg(`<path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12z" fill="currentColor"/>`, "bolt"),
  left: svg(`<path d="M15 5l-7 7 7 7"/>`, "left"),
  right: svg(`<path d="M9 5l7 7-7 7"/>`, "right"),
  up: svg(`<path d="M5 15l7-7 7 7"/>`, "up"),
  down: svg(`<path d="M5 9l7 7 7-7"/>`, "down"),
  menu: svg(`<path d="M4 7h16M4 12h16M4 17h16"/>`, "menu"),
  expand: svg(`<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>`, "expand"),
  /** Secret Commit styles */
  strike: svg(
    `<path d="M9 7.5h7a4 4 0 0 1 4 4v1.8a4.2 4.2 0 0 1-4.2 4.2H11a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".18"/><path d="M12.6 7.6v3.6M16.2 7.8v3.4"/><path d="M9 12.4h5.2a1.6 1.6 0 0 1 0 3.2H9"/><path d="M9 9.2H6.6v6.4H9"/><path d="M1.8 9.5h2.6M1.2 12.4h3.2M1.8 15.3h2.6"/>`,
    "strike",
  ),
  grab: svg(
    `<path d="M6 13V6.5a1.5 1.5 0 0 1 3 0V11M9 10.5V4.5a1.5 1.5 0 0 1 3 0V11M12 11V5.5a1.5 1.5 0 0 1 3 0V12M15 12V8.5a1.5 1.5 0 0 1 3 0v6c0 3.6-2.6 6.5-6.2 6.5H11c-2.3 0-3.7-1-5-2.8L3.3 14.4a1.5 1.5 0 0 1 2.4-1.9L6 13"/>`,
    "grab",
  ),
  evade: svg(
    `<path d="M3 8.5h9.5a3 3 0 1 0-3-3"/><path d="M3 13h14.5a3 3 0 1 1-3 3"/><path d="M3 17.5h6"/>`,
    "evade",
  ),
};

/** style index → icon (0 STRIKE, 1 GRAB, 2 EVADE) */
export const STYLE_ICON = [ICON.strike, ICON.grab, ICON.evade];
