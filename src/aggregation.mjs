import { normalizedUnderlying } from "./categories.mjs";

export function positionMarketValue(position) {
  return position.marketValue ?? position.quantity * position.marketPrice;
}

export function isOption(position) {
  return (position.securityType ?? "equity").toLowerCase() === "option" || Boolean(position.optionType);
}

export function optionDeltaExposureValue(position) {
  if (!isOption(position)) {
    return 0;
  }
  if (position.optionDelta === undefined || position.optionDelta === null) {
    throw new Error(`Missing option delta for ${position.symbol}`);
  }
  if (position.underlyingPrice === undefined || position.underlyingPrice === null) {
    throw new Error(`Missing underlying price for ${position.symbol}`);
  }

  const multiplier = position.contractMultiplier ?? 100;
  return position.optionDelta * position.quantity * multiplier * position.underlyingPrice;
}

export function aggregateExposure({
  positions,
  fx,
  categoryBook,
  groupBy = "symbol",
  categoryDimension,
  optionExposureFallback = "none",
}) {
  const buckets = new Map();

  for (const position of positions) {
    const key = bucketKey(position, categoryBook, groupBy, categoryDimension);
    const bucket = getBucket(buckets, key);
    bucket.sourceAccounts.add(position.accountId);

    if (isOption(position)) {
      bucket.optionMarketValue += fx.convert(positionMarketValue(position), position.currency);
      try {
        bucket.optionDeltaMarketValue += fx.convert(optionDeltaExposureValue(position), position.currency);
      } catch (error) {
        if (optionExposureFallback === "marketValue") {
          bucket.optionDeltaMarketValue += fx.convert(positionMarketValue(position), position.currency);
        }
        bucket.warnings.push(error.message);
      }
    } else {
      bucket.directMarketValue += fx.convert(positionMarketValue(position), position.currency);
    }
  }

  const portfolioTotal = [...buckets.values()].reduce(
    (sum, bucket) => sum + bucket.directMarketValue + bucket.optionDeltaMarketValue,
    0,
  );

  return [...buckets.entries()]
    .map(([key, bucket]) => {
      const totalExposureValue = bucket.directMarketValue + bucket.optionDeltaMarketValue;
      return {
        key,
        label: key,
        reportCurrency: fx.reportCurrency,
        directMarketValue: roundMoney(bucket.directMarketValue),
        optionDeltaMarketValue: roundMoney(bucket.optionDeltaMarketValue),
        optionMarketValue: roundMoney(bucket.optionMarketValue),
        totalExposureValue: roundMoney(totalExposureValue),
        percentOfPortfolio: portfolioTotal === 0 ? 0 : roundPercent((totalExposureValue / portfolioTotal) * 100),
        sourceAccounts: [...bucket.sourceAccounts].sort(),
        warnings: bucket.warnings,
      };
    })
    .sort((a, b) => Math.abs(b.totalExposureValue) - Math.abs(a.totalExposureValue));
}

function bucketKey(position, categoryBook, groupBy, categoryDimension) {
  if (groupBy === "symbol") {
    return normalizedUnderlying(position);
  }
  if (groupBy === "category") {
    if (!categoryBook || !categoryDimension) {
      throw new Error("Category grouping requires a category book and dimension");
    }
    return categoryBook.categoryFor(position, categoryDimension);
  }
  throw new Error(`Unsupported groupBy value: ${groupBy}`);
}

function getBucket(buckets, key) {
  if (!buckets.has(key)) {
    buckets.set(key, {
      directMarketValue: 0,
      optionDeltaMarketValue: 0,
      optionMarketValue: 0,
      sourceAccounts: new Set(),
      warnings: [],
    });
  }
  return buckets.get(key);
}

export function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundPercent(value) {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}
