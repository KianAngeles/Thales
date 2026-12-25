// Not in credits.ts, which imports the Prisma client: buttons load this in the browser.

const creditFormat = new Intl.NumberFormat("en-US");

/** Why a button that spends credits can't be pressed, or null when it can. */
export function creditShortage(price: number, creditsLeft: number): string | null {
  return price > creditsLeft
    ? `This needs up to ${creditFormat.format(price)} credits and you have ${creditFormat.format(creditsLeft)} left today.`
    : null;
}
