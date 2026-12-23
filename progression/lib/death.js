// La mort du personnage. Ce que base en dit reste vrai jusqu'à la fin du
// combat suivant : le script la suit lui-même, pour reprendre une fois qu'il en
// a tenu compte.

import { onFight } from "asterobot:fight";

let pending = false;

export function followDeaths() {
  onFight((event) => {
    if (event.type === "ended") {
      pending = !event.summary.alive;
    }
  });
}

// Le personnage est-il mort, sans que le script en ait encore tenu compte ?
export function died() {
  return pending;
}

// Une mort, qu'elle soit suivie par le script ou dite par une étape de base.
export function isDeath(error) {
  return pending || /the character died|mort en route/.test(String(error?.message ?? error));
}

export function forgetDeath() {
  pending = false;
}
