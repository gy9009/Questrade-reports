const DEFAULT_LOGIN_BASE = "https://login.questrade.com";

export class QuestradeClient {
  constructor({ tokenSet, fetchImpl = fetch }) {
    this.tokenSet = tokenSet;
    this.fetch = fetchImpl;
  }

  static async fromRefreshToken({
    refreshToken,
    loginBase = DEFAULT_LOGIN_BASE,
    fetchImpl = fetch,
  }) {
    const tokenSet = await redeemRefreshToken({ refreshToken, loginBase, fetchImpl });
    return new QuestradeClient({ tokenSet, fetchImpl });
  }

  static async fromEnv({ fetchImpl = fetch } = {}) {
    const refreshToken = process.env.QUESTRADE_REFRESH_TOKEN;
    if (!refreshToken) {
      throw new Error("QUESTRADE_REFRESH_TOKEN is not set");
    }
    return QuestradeClient.fromRefreshToken({
      refreshToken,
      loginBase: process.env.QUESTRADE_LOGIN_BASE ?? DEFAULT_LOGIN_BASE,
      fetchImpl,
    });
  }

  async getAccounts() {
    const payload = await this.get("accounts");
    return payload.accounts ?? [];
  }

  async getPositions(accountId) {
    const payload = await this.get(`accounts/${encodeURIComponent(accountId)}/positions`);
    return payload.positions ?? [];
  }

  async getBalances(accountId) {
    return this.get(`accounts/${encodeURIComponent(accountId)}/balances`);
  }

  async getSymbols(symbolIds) {
    const uniqueIds = [...new Set(symbolIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return [];
    }

    const symbols = [];
    for (const chunk of chunks(uniqueIds, 100)) {
      const payload = await this.get(`symbols?ids=${chunk.join(",")}`);
      symbols.push(...(payload.symbols ?? []));
    }
    return symbols;
  }

  async getQuotes(symbolIds) {
    const uniqueIds = [...new Set(symbolIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return [];
    }

    const quotes = [];
    for (const chunk of chunks(uniqueIds, 100)) {
      const payload = await this.get(`markets/quotes?ids=${chunk.join(",")}`);
      quotes.push(...(payload.quotes ?? []));
    }
    return quotes;
  }

  async getOptionQuotes(optionIds) {
    const uniqueIds = [...new Set(optionIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return [];
    }

    const optionQuotes = [];
    for (const chunk of chunks(uniqueIds, 100)) {
      const payload = await this.post("markets/quotes/options", { optionIds: chunk });
      optionQuotes.push(...(payload.optionQuotes ?? payload.quotes ?? []));
    }
    return optionQuotes;
  }

  async get(path) {
    const url = new URL(`v1/${path}`, this.tokenSet.apiServer).toString();
    const response = await this.fetch(url, {
      headers: {
        Authorization: `Bearer ${this.tokenSet.accessToken}`,
      },
    });
    if (!response.ok) {
      throw new Error(`Questrade API request failed: ${response.status} ${response.statusText}`);
    }
    return response.json();
  }

  async post(path, body) {
    const url = new URL(`v1/${path}`, this.tokenSet.apiServer).toString();
    const response = await this.fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.tokenSet.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`Questrade API request failed: ${response.status} ${response.statusText}`);
    }
    return response.json();
  }
}

function chunks(values, size) {
  const groups = [];
  for (let index = 0; index < values.length; index += size) {
    groups.push(values.slice(index, index + size));
  }
  return groups;
}

export async function redeemRefreshToken({
  refreshToken,
  loginBase = DEFAULT_LOGIN_BASE,
  fetchImpl = fetch,
}) {
  const url = new URL("/oauth2/token", loginBase);
  url.searchParams.set("grant_type", "refresh_token");
  url.searchParams.set("refresh_token", refreshToken);

  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Questrade token refresh failed: ${response.status} ${response.statusText}`);
  }
  const payload = await response.json();
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    apiServer: payload.api_server,
    expiresIn: payload.expires_in,
    tokenType: payload.token_type ?? "Bearer",
  };
}

export function redactSecret(value, visible = 4) {
  if (value.length <= visible * 2) {
    return "*".repeat(value.length);
  }
  return `${value.slice(0, visible)}...${value.slice(-visible)}`;
}
