export const UNCATEGORIZED = "Uncategorized";

export class CategoryBook {
  constructor(rules = []) {
    this.rules = [...rules].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  }

  categoryFor(position, dimension) {
    const match = this.rules.find(
      (rule) => rule.categoryDimension === dimension && matchesRule(position, rule),
    );
    return match?.categoryName ?? UNCATEGORIZED;
  }

  assignmentsFor(position) {
    const dimensions = [...new Set(this.rules.map((rule) => rule.categoryDimension))].sort();
    return Object.fromEntries(
      dimensions.map((dimension) => [dimension, this.categoryFor(position, dimension)]),
    );
  }
}

export function matchesRule(position, rule) {
  const matchValue = rule.matchValue.toUpperCase();
  if (rule.matchType === "symbol") {
    return normalizedSymbol(position) === matchValue;
  }
  if (rule.matchType === "underlying_symbol") {
    return normalizedUnderlying(position) === matchValue;
  }
  if (rule.matchType === "security_type") {
    return (position.securityType ?? "equity").toLowerCase() === rule.matchValue.toLowerCase();
  }
  return false;
}

export function normalizedSymbol(position) {
  return position.symbol.toUpperCase();
}

export function normalizedUnderlying(position) {
  return (position.underlyingSymbol ?? position.symbol).toUpperCase();
}
