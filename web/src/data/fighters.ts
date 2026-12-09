/** Signature powers: I = power 1, O = power 2. Effects live in game/powers.ts. */
export type PowerId = "fireball" | "rush" | "bolt" | "phase" | "hammer" | "quake" | "lightning" | "tornado";
export interface PowerDef {
  id: PowerId;
  name: string;
  blurb: string;
}

export interface FighterDef {
  id: number;
  name: string;
  title: string;
  origin: string;
  model: string;
  color: string; // accent
  scale: number;
  speed: number; // walk speed m/s
  power: number; // damage multiplier in the brawl
  bio: string;
  moves: { light: string; heavy: string; kick: string; special: string };
  powers: [PowerDef, PowerDef];
  finisher: string;
}

export const FIGHTERS: FighterDef[] = [
  {
    id: 0,
    name: "IRONHAND ADÉ",
    title: "The Lagos Anvil",
    origin: "Lagos",
    model: "models/ironhand_ade.glb",
    color: "#E0A440",
    scale: 1.0,
    speed: 2.3,
    power: 1.1,
    bio: "Ring champion of the bus-park pits. Hits like a danfo with no brakes.",
    moves: { light: "Jab Rattle", heavy: "Anvil Cross", kick: "Market Run", special: "Okada Uppercut" },
    powers: [
      { id: "fireball", name: "Furnace Fist", blurb: "throws a blazing fireball" },
      { id: "rush", name: "Danfo Rush", blurb: "charges across the pit, fist first" },
    ],
    finisher: "LAST STOP",
  },
  {
    id: 1,
    name: "NYXA",
    title: "The Void Sentinel",
    origin: "Unknown",
    model: "models/nyxa.glb",
    color: "#8C6BFF",
    scale: 1.0,
    speed: 2.8,
    power: 0.95,
    bio: "Walks between seconds. Her blade is already where you are going.",
    moves: { light: "Null Lash", heavy: "Void Cross", kick: "Crescent Kick", special: "Eclipse Rend" },
    powers: [
      { id: "bolt", name: "Glyph Bolt", blurb: "a fast orb of void light" },
      { id: "phase", name: "Phase Step", blurb: "teleports behind you and strikes" },
    ],
    finisher: "SEALED SHUT",
  },
  {
    id: 2,
    name: "KORRAN",
    title: "Molten Titan of Ruins",
    origin: "The Ash Wastes",
    model: "models/korran.glb",
    color: "#FF8A57",
    scale: 1.14,
    speed: 1.8,
    power: 1.3,
    bio: "A volcano that learned to walk. Slow. Inevitable.",
    moves: { light: "Cinder Jab", heavy: "Magma Clamp", kick: "Ash Sweep", special: "Lava Rise" },
    powers: [
      { id: "hammer", name: "Magma Hammer", blurb: "hurls a spinning molten hammer" },
      { id: "quake", name: "Quake Stomp", blurb: "a shockwave that runs along the ground" },
    ],
    finisher: "ERUPTION",
  },
  {
    id: 3,
    name: "HARMATTAN",
    title: "The Desert Valkyrie",
    origin: "The Sahel",
    model: "models/harmattan.glb",
    color: "#E5384F",
    scale: 1.0,
    speed: 2.6,
    power: 1.0,
    bio: "Rides the dry wind. Twin daggers, zero mercy.",
    moves: { light: "Sand Flick", heavy: "Dune Breaker", kick: "Sirocco Kick", special: "Red Wind" },
    powers: [
      { id: "lightning", name: "Red Lightning", blurb: "calls a bolt down on your head" },
      { id: "tornado", name: "Dust Devil", blurb: "a sand tornado that lifts you off your feet" },
    ],
    finisher: "DRY SEASON",
  },
];

/** Solo ladder: 8 floors, the boss fighter cycles through the roster (same as the contract). */
export const FLOORS = [
  "Floor 1 — The Pit",
  "Floor 2 — Rust Market",
  "Floor 3 — Ash Steps",
  "Floor 4 — Glyph Hall",
  "Floor 5 — Bloodline Bridge",
  "Floor 6 — The Forge",
  "Floor 7 — Eclipse Gate",
  "Floor 8 — THE LOCK",
];

export const bossHp = (floor: number) => 60 + floor * 15;

/** Match format (mirrors BloodlockCore): best of 3 rounds of 2 minutes, 3 Secret Commits per fighter. */
export const ROUND_TIME = 120;
export const ROUNDS_TO_WIN = 2;
export const MAX_ROUNDS = 5;
export const COMMITS = 3;
