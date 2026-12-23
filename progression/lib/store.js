// Ce qui se garde dans la mémoire du bot, par personnage.

import { currentMap, memory } from "asterobot:bot";

function key(name) {
  const id = currentMap()?.characterId;

  if (id === undefined) {
    throw new Error("le personnage n'est pas encore connu");
  }

  return `progression/${name}/${id}`;
}

export function load(name) {
  return memory.get(key(name));
}

export function store(name, value) {
  memory.set(key(name), value);
}
