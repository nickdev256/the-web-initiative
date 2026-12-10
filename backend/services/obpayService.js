
import crypto from "node:crypto";

// ==================================================
// OBPAY CONFIGURATION
// ==================================================

const OBPAY_BASE_URL = (
  process.env.OBPAY_BASE_URL ||
  "https://obpay.online/api/public/v1"
).replace(/\/+$/, "");

const OBPAY_CURRENCY = "USD";

// ==================================================
// AUTHENTICATION
// ==================================================

function requireObPayConfig() {
  const apiKey = process.env.OBPAY_SECRET_KEY;

  if (!apiKey) {
    throw new Error(
      "ObPay API key is missing. Configure OBPAY_SECRET_KEY."
    );
  }

  return apiKey;
}

// ==================================================
// HTTP REQUEST HELPER
// ==================================================

async function obpayRequest(path, options = {}) {
  const apiKey = requireObPayConfig();

  let response;

  try {
    response = await fetch(`${OBPAY_BASE_URL}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...options.headers,
      },
    });
  } catch (error) {
    // A network error does not prove that ObPay
    // failed to process a checkout request.
    error.providerUncertain = true;
    throw error;
  }

  let result;

  try {
    result = await response.json();
  } catch {
    const error = new Error(
      `ObPay returned an invalid response. HTTP ${response.status}.`
    );

    error.providerUncertain = response.ok;
    throw error;
  }

  if (!response.ok || result?.success !== true) {
    const message =
      result?.message ||
      result?.error ||
      `ObPay request failed. HTTP ${response.status}.`;

    const error = new Error(
      typeof message === "string"
        ? message
        : JSON.stringify(message)
    );

    error.httpStatus = response.status;

    // ObPay may return HTTP 200 with success:false
    // when checkout submission is uncertain.
    error.providerUncertain =
      response.ok && result?.success === false;

    throw error;
  }

  return result.data;
}

// ==================================================
// DONATION VALIDATION
// ==================================================

function validateDonation(donation) {
  if (!donation?.id || !donation?.reference) {
    throw new Error(
      "Donation ID and reference are required."
    );
  }

  const amount = Number(donation.amount);

  if (
    !Number.isFinite(amount) ||
    amount < 0.5 ||
    Math.round(amount * 100) !== amount * 100
  ) {
    throw new Error(
      "ObPay USD donations must be at least $0.50 and have no more than two decimal places."
    );
  }

  if (
    String(donation.currency || "").trim().toUpperCase() !==
    OBPAY_CURRENCY
  ) {
    throw new Error(
      "ObPay card donations must use USD."
    );
  }

  const customerName = String(
    donation.donorName ||
      donation.customer_name ||
      donation.full_name ||
      ""
  ).trim();

  if (!customerName) {
    throw new Error("Donor full name is required.");
  }

  return {
    amount,
    customerName,
    reference: String(donation.reference).trim(),
  };
}

// ==================================================
// CHECKOUT URL VALIDATION
// ==================================================

function validateCheckoutUrl(url) {
  if (!url || typeof url !== "string") {
    throw new Error(
      "ObPay did not return a checkout URL."
    );
  }

  let parsed;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      "ObPay returned an invalid checkout URL."
    );
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      "ObPay returned an invalid or insecure checkout URL."
    );
  }

  return parsed.toString();
}

// ==================================================
// CALLBACK AND REDIRECT URLS
// ==================================================

function getPublicBackendUrl() {
  const value = String(
    process.env.BACKEND_URL || ""
  ).replace(/\/+$/, "");

  if (!value.startsWith("https://")) {
    throw new Error(
      "BACKEND_URL must be a public HTTPS URL."
    );
  }

  return value;
}

function getCallbackUrl() {
  const configuredUrl = String(
    process.env.OBPAY_CALLBACK_URL || ""
  ).trim();

  if (configuredUrl) {
    return validateCheckoutUrl(configuredUrl);
  }

  return (
    `${getPublicBackendUrl()}/api/payments/obpay/webhook`
  );
}

function getFrontendRedirectUrl(reference) {
  const frontendUrl = String(
    process.env.FRONTEND_URL ||
      "http://localhost:5173"
  ).replace(/\/+$/, "");

  const redirect = new URL("/donate", frontendUrl);

  redirect.searchParams.set("payment", "pending");
  redirect.searchParams.set("reference", reference);

  return redirect.toString();
}

// ==================================================
// CREATE OBPAY HOSTED CARD CHECKOUT
// POST /services/cards
// ==================================================

export async function createObPayCheckout(donation) {
  const {
    amount,
    customerName,
    reference,
  } = validateDonation(donation);

  const customerEmail = String(
    donation.email || ""
  ).trim().toLowerCase();

  if (
    customerEmail &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)
  ) {
    throw new Error(
      "A valid donor email address is required."
    );
  }

  const cause = String(
    donation.cause ||
      "Donation to The Web Initiative Ltd"
  ).trim();

  const payload = {
    reference,
    amount,
    currency: OBPAY_CURRENCY,
    customer_name: customerName,
    customer_email: customerEmail,
    description:
      `Donation to The Web Initiative Ltd - ${cause}`,
    callback_url: getCallbackUrl(),
    redirect_url: getFrontendRedirectUrl(reference),
  };

  console.log("OBPAY CHECKOUT REQUEST:", {
    reference,
    amount,
    currency: OBPAY_CURRENCY,
    customerName,
    hasEmail: Boolean(customerEmail),
  });

  let data;

  try {
    data = await obpayRequest("/services/cards", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (error) {
    // Preserve the reference so the same transaction
    // can be checked before another checkout is created.
    error.paymentReference = reference;
    throw error;
  }

  if (data?.reference !== reference) {
    const error = new Error(
      "ObPay returned a different payment reference."
    );

    error.paymentReference = reference;
    error.providerUncertain = true;

    throw error;
  }

  const checkoutUrl = validateCheckoutUrl(
    data.checkout_url
  );

  console.log("OBPAY CHECKOUT RESPONSE:", {
    reference: data.reference,
    amount: data.amount,
    currency: data.currency,
    status: data.status,
  });

  return {
    checkoutUrl,
    providerReference: data.reference,
    status: data.status || "pending",
    provider: "obpay",
  };
}

// ==================================================
// VERIFY TRANSACTION
// GET /transactions/{reference}
// ==================================================

export async function verifyObPayTransaction(reference) {
  const cleanReference = String(
    reference || ""
  ).trim();

  if (!cleanReference) {
    throw new Error(
      "ObPay transaction reference is required."
    );
  }

  return obpayRequest(
    `/transactions/${encodeURIComponent(cleanReference)}`,
    {
      method: "GET",
    }
  );
}

// ==================================================
// VERIFY OBPAY WEBHOOK SIGNATURE
// ==================================================

export function verifyObPayWebhookSignature({
  payload,
  signature,
}) {
  const secret = process.env.OBPAY_WEBHOOK_SECRET;

  if (!secret || !payload || !signature) {
    return false;
  }

  const rawBody = Buffer.isBuffer(payload)
    ? payload
    : Buffer.from(payload);

  const received = String(signature).trim();

  // ObPay supplies a 64-character hexadecimal
  // HMAC-SHA256 signature.
  if (!/^[0-9a-f]{64}$/i.test(received)) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest();

  const receivedBuffer = Buffer.from(
    received,
    "hex"
  );

  return (
    receivedBuffer.length === expected.length &&
    crypto.timingSafeEqual(
      receivedBuffer,
      expected
    )
  );
}

// ==================================================
// TEST OBPAY MERCHANT CONNECTION
// GET /ping
// ==================================================

export async function testObPayConnection() {
  return obpayRequest("/ping", {
    method: "GET",
  });
}
