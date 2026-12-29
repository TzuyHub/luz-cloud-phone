"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "public");
const output = path.join(root, "dist");
const apiBaseUrl = (process.env.PAGES_API_BASE_URL || "").trim().replace(/\/+$/, "");

if (apiBaseUrl) {
  let apiUrl;
  try {
    apiUrl = new URL(apiBaseUrl);
  } catch {
    throw new Error("PAGES_API_BASE_URL must be an absolute HTTP(S) URL.");
  }
  if (!["http:", "https:"].includes(apiUrl.protocol)) {
    throw new Error("PAGES_API_BASE_URL must use HTTP or HTTPS.");
  }
  if (
    apiUrl.username ||
    apiUrl.password ||
    apiUrl.search ||
    apiUrl.hash
  ) {
    throw new Error(
      "PAGES_API_BASE_URL must not contain credentials, query strings, or fragments."
    );
  }
  if (process.env.NODE_ENV === "production" && apiUrl.protocol !== "https:") {
    throw new Error("PAGES_API_BASE_URL must use HTTPS in production.");
  }
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(root, "index.html"), path.join(output, "index.html"));
fs.cpSync(source, path.join(output, "public"), { recursive: true });
fs.writeFileSync(
  path.join(output, "config.js"),
  `window.LUZ_CONFIG = { apiBaseUrl: ${JSON.stringify(apiBaseUrl)} };\n`,
  { mode: 0o644 }
);
fs.writeFileSync(path.join(output, ".nojekyll"), "");
console.log(`Built static Pages assets in dist/ with API base ${apiBaseUrl || "(same origin)"}.`);
