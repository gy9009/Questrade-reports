export class FxConverter {
  constructor(reportCurrency, rates = {}) {
    this.reportCurrency = reportCurrency.toUpperCase();
    this.rates = rates;
  }

  convert(amount, fromCurrency) {
    const source = fromCurrency.toUpperCase();
    if (source === this.reportCurrency) {
      return amount;
    }

    const rate = this.rates[`${source}->${this.reportCurrency}`];
    if (rate === undefined) {
      throw new Error(`Missing FX rate for ${source}->${this.reportCurrency}`);
    }

    return amount * rate;
  }
}
