// Ce que la console dit d'une fabrication : les ingrédients au départ, puis ce
// qu'il manque chaque fois que cela change.

import { botInfo, botWarn } from "asterobot:bot";

let title;
let left = new Map();

// Annonce ce que le script cherche, et rend de quoi dire la suite. read rend
// les ingrédients : { item, have, need }, sacs et banque compris. Une annonce
// déjà faite n'est pas répétée : seul ce qui a changé est dit.
export async function announce(name, intro, read, nameOf) {
  const check = safely(async () => {
    const parts = await read();
    const now = new Map(parts.filter(({ have, need }) => have < need).map(({ item, have, need }) => [item, need - have]));

    if (title !== name) {
      title = name;
      left = now;
      botInfo(`progression : ${intro} : ${parts.map(({ item, have, need }) => `${nameOf(item)} ${have}/${need}`).join(", ")} (sacs et banque)`);

      return;
    }

    const changed = new Set([...left.keys(), ...now.keys()].filter((item) => left.get(item) !== now.get(item)));

    if (changed.size === 0) {
      return;
    }

    const gained = [...changed].filter((item) => (left.get(item) ?? 0) > (now.get(item) ?? 0))
      .map((item) => `+${left.get(item) - (now.get(item) ?? 0)} ${nameOf(item)}`);

    left = now;
    botInfo(`progression : ${name} : ${gained.length > 0 ? `${gained.join(", ")}. ` : ""}${now.size > 0
      ? `Il manque encore ${[...now].map(([item, count]) => `${count} ${nameOf(item)}`).join(", ")}`
      : "Tous les ingrédients sont là"}`);
  });

  await check();

  return check;
}

// Dit une fois pourquoi une pièce est cherchée sur les monstres.
export function announceDrop(name, reason) {
  const key = `${name} : ${reason}`;

  if (title !== key) {
    title = key;
    left = new Map();
    botInfo(`progression : ${name} cherché directement sur les monstres, car ${reason}`);
  }
}

// Après une fabrication, la même annonce doit pouvoir revenir.
export function forgetAnnounce() {
  title = undefined;
  left = new Map();
}

// Un message de moins ne doit pas arrêter le script.
function safely(tell) {
  return async () => {
    try {
      await tell();
    } catch (error) {
      botWarn(`progression : ingrédients non affichés : ${error?.message ?? error}`);
    }
  };
}
