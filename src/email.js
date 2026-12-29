"use strict";

const MAX_EMAIL_TIMEOUT_MS = 5_000;
const configuredEmailTimeout = Number(process.env.EMAIL_DELIVERY_TIMEOUT_MS);
const emailTimeoutMs = Number.isInteger(configuredEmailTimeout) &&
  configuredEmailTimeout > 0
  ? Math.min(configuredEmailTimeout, MAX_EMAIL_TIMEOUT_MS)
  : MAX_EMAIL_TIMEOUT_MS;

function isEmailConfigured() {
  return Boolean(
    process.env.EMAIL_PROVIDER_URL &&
    process.env.EMAIL_PROVIDER_TOKEN &&
    process.env.EMAIL_FROM
  );
}

async function sendEmail({ to, subject, text }) {
  if (!isEmailConfigured()) {
    throw new Error("Email delivery is not configured.");
  }

  const providerUrl = new URL(process.env.EMAIL_PROVIDER_URL);
  if (
    !["http:", "https:"].includes(providerUrl.protocol) ||
    (process.env.NODE_ENV === "production" && providerUrl.protocol !== "https:")
  ) {
    throw new Error("Email provider must use HTTPS in production.");
  }

  const response = await fetch(providerUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.EMAIL_PROVIDER_TOKEN}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to,
      subject,
      text
    }),
    signal: AbortSignal.timeout(emailTimeoutMs)
  });
  if (!response.ok) {
    throw new Error(`Email provider rejected delivery (${response.status}).`);
  }
}

function accountLink(fragment) {
  const configuredUrl = (
    process.env.PUBLIC_APP_URL ||
    `http://localhost:${process.env.PORT || 3000}`
  ).trim();
  let appUrl;
  try {
    appUrl = new URL(configuredUrl);
  } catch {
    throw new Error("PUBLIC_APP_URL must be a valid absolute HTTP(S) URL.");
  }
  if (
    !["http:", "https:"].includes(appUrl.protocol) ||
    (process.env.NODE_ENV === "production" && appUrl.protocol !== "https:")
  ) {
    throw new Error("PUBLIC_APP_URL must use HTTPS in production.");
  }
  const baseUrl = appUrl.toString().replace(/\/+$/, "");
  return `${baseUrl}/#${fragment}`;
}

module.exports = { accountLink, isEmailConfigured, sendEmail };
