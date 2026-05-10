import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function loadDotEnv(path = ".env") {
  if (!existsSync(path)) {
    return false;
  }

  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const value = unquote(trimmed.slice(separator + 1).trim());
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  return true;
}

export function updateDotEnvValue(key, value, path = ".env") {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : [];
  let replaced = false;
  const updated = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return line;
    }

    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      return line;
    }

    const existingKey = trimmed.slice(0, separator).trim();
    if (existingKey !== key) {
      return line;
    }

    replaced = true;
    return `${key}=${quoteEnvValue(value)}`;
  });

  if (!replaced) {
    updated.push(`${key}=${quoteEnvValue(value)}`);
  }

  writeFileSync(path, `${updated.join("\n").replace(/\n+$/, "")}\n`, "utf8");
}

function unquote(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function quoteEnvValue(value) {
  if (/^[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}
