// Les erreurs qui arrêtent le script pour de bon. Les autres sont peut-être
// passagères : la boucle les réessaie. Une mort est traitée à part.

export class FinalError extends Error {}

export function isFinal(error) {
  const message = String(error?.message ?? error);

  return error instanceof FinalError || /runtime closed|session closed/i.test(message);
}
