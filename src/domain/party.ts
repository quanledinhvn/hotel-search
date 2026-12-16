export interface Party {
  adults: number;
  children: number;
  occupancy: number;
}

export function isAgeList(value: unknown): value is number[] {
  return Array.isArray(value) &&
    value.every((age) => Number.isInteger(age) && age >= 0 && age <= 200);
}

export function classifyParty(adults: number, ages: readonly number[]): Party {
  let children = 0;
  for (const age of ages) {
    if (age >= 12) adults += 1;
    else if (age >= 2) children += 1;
  }
  return { adults, children, occupancy: adults + children };
}
