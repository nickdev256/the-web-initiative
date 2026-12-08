
import { createNylonPay } from "@nile-squad/nylonpay-ts";

// ==================================================
// NYLON PAY CONFIGURATION
// ==================================================

const DEFAULT_BASE_URL =
  "https://api.nylonpay.com/api/services";

function requireNylonPayConfig() {
  const apiKey = process.env.NYLONPAY_API_KEY;
  const apiSecret = process.env.NYLONPAY_API_SECRET;

  if (!apiKey || !apiSecret) {
    throw new Error(
      "Nylon Pay credentials are missing. Configure NYLONPAY_API_KEY and NYLONPAY_API_SECRET."
    );
  }

  return { apiKey, apiSecret };
}

function getNylonPayClient() {
  const { apiKey, apiSecret } = requireNylonPayConfig();

  return createNylonPay({
    apiKey,
    apiSecret,

    baseUrl:
      process.env.NYLONPAY_BASE_URL || DEFAULT_BASE_URL,

    onError: (error) => {
      console.error(
        "Nylon Pay SDK error:",
        error?.message || error
      );
    },
  });
}

// ==================================================
// GENERAL HELPERS
// ==================================================

function getResultValue(result, operation) {
  if (!result || result.isOk !== true) {
    const message =
      typeof result?.error === "string"
        ? result.error
        : result?.error?.message ||
          `Nylon Pay ${operation} failed.`;

    throw new Error(message);
  }

  if (
    result.value === undefined ||
    result.value === null
  ) {
    throw new Error(
      `Nylon Pay ${operation} returned an empty response.`
    );
  }

  return result.value;
}

function cleanText(value, fallback = "") {
  return String(value || fallback).trim();
}

function validateDonation(donation) {
  if (!donation?.id || !donation?.reference) {
    throw new Error(
      "Donation ID and reference are required."
    );
  }

  const amount = Number(donation.amount);

  if (
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    throw new Error(
      "A valid donation amount is required."
    );
  }

  return amount;
}

function validateEmail(email) {
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error(
      "A valid customer email is required for card checkout."
    );
  }

  return email;
}

function validateCheckoutUrl(url) {
  if (
    typeof url !== "string" ||
    !url.trim()
  ) {
    throw new Error(
      "Nylon Pay did not return a checkout URL."
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(
      "Nylon Pay returned an invalid checkout URL."
    );
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(
      "Nylon Pay returned an insecure checkout URL."
    );
  }

  return parsedUrl.toString();
}

function getFrontendUrl() {
  const frontendUrl = (
    process.env.FRONTEND_URL ||
    "http://localhost:5173"
  ).replace(/\/+$/, "");

  let parsedUrl;

  try {
    parsedUrl = new URL(frontendUrl);
  } catch {
    throw new Error(
      "FRONTEND_URL is not a valid URL."
    );
  }

  if (
    process.env.NODE_ENV === "production" &&
    parsedUrl.protocol !== "https:"
  ) {
    throw new Error(
      "FRONTEND_URL must use HTTPS in production."
    );
  }

  return frontendUrl;
}

function getIdentifier(reference, identifierType) {
  const identifier = String(reference || "").trim();

  if (!identifier) {
    throw new Error(
      "Nylon Pay transaction identifier is missing."
    );
  }

  if (
    identifierType !== "id" &&
    identifierType !== "reference"
  ) {
    throw new Error(
      "Invalid Nylon Pay transaction identifier type."
    );
  }

  return identifier;
}

// ==================================================
// CREATE NYLON PAY CARD CHECKOUT
// Visa / Mastercard hosted checkout
// ==================================================

export async function createNylonPayCheckout(donation) {
  const amount = validateDonation(donation);

  // The current donation controller uses USD.
  // Do not assume other currencies are enabled on
  // your particular Nylon Pay merchant account.

  const currency = cleanText(
    donation.currency,
    "USD"
  ).toUpperCase();

  if (currency !== "USD") {
    throw new Error(
      "Card donations must use USD."
    );
  }

  const customerEmail = validateEmail(
    cleanText(donation.email).toLowerCase()
  );

  const frontendUrl = getFrontendUrl();

  const client = getNylonPayClient();

  const description = cleanText(
    donation.cause,
    "Donation to The Web Initiative Limited"
  ).slice(0, 127);

  const donationReference = String(
    donation.reference
  );

  // --------------------------------------------------
  // CREATE HOSTED INVOICE
  // --------------------------------------------------

  const result = await client.createInvoice({
    amount,
    currency,

    description:
      `Donation ${donationReference} - ${description}`,

    items: [
      {
        name: `Donation - ${description}`,
        quantity: 1,
        unitPrice: amount,
      },
    ],

    redirectUrl:
      `${frontendUrl}/donate?payment=pending&reference=${encodeURIComponent(
        donationReference
      )}`,
  });

  const invoice = getResultValue(
    result,
    "card checkout creation"
  );

  if (
    !invoice ||
    typeof invoice !== "object" ||
    Array.isArray(invoice)
  ) {
    throw new Error(
      "Nylon Pay returned an invalid invoice response."
    );
  }

  // --------------------------------------------------
  // VALIDATE CHECKOUT URL
  // --------------------------------------------------

  const checkoutUrl = validateCheckoutUrl(
    invoice.url
  );

  // --------------------------------------------------
  // IDENTIFY NYLON PAY INVOICE
  // --------------------------------------------------

  let providerReference = null;
  let providerReferenceType = null;

  if (
    invoice.reference &&
    String(invoice.reference).trim()
  ) {
    providerReference = String(
      invoice.reference
    );

    providerReferenceType = "reference";
  } else if (
    invoice.id ||
    invoice.invoiceId
  ) {
    providerReference = String(
      invoice.id || invoice.invoiceId
    );

    providerReferenceType = "id";
  }

  if (!providerReference) {
    throw new Error(
      "Nylon Pay did not return a usable invoice reference or ID."
    );
  }

  // --------------------------------------------------
  // CHECKOUT DIAGNOSTICS
  // --------------------------------------------------

  const checkoutHost = new URL(
    checkoutUrl
  ).hostname;

  console.log("NYLON PAY CHECKOUT CREATED:", {
    provider: "nylonpay",
    invoiceId: invoice.id || null,
    invoiceReference: invoice.reference || null,
    providerReferenceType,
    checkoutHost,
    customerEmail,
  });

  return {
    checkoutUrl,
    providerReference,
    providerReferenceType,
    status: "pending",
    provider: "nylonpay",
  };
}

// ==================================================
// VERIFY NYLON PAY TRANSACTION
// Supports provider transaction ID or reference
// ==================================================

export async function verifyNylonPayTransaction(
  reference,
  identifierType = "reference"
) {
  const identifier = getIdentifier(
    reference,
    identifierType
  );

  const client = getNylonPayClient();

  const lookup =
    identifierType === "id"
      ? { id: identifier }
      : { reference: identifier };

  const result = await client.getTransaction(
    lookup
  );

  const transaction = getResultValue(
    result,
    "transaction verification"
  );

  if (
    !transaction ||
    typeof transaction !== "object" ||
    Array.isArray(transaction)
  ) {
    throw new Error(
      "Nylon Pay returned incomplete transaction information."
    );
  }

  return transaction;
}

// ==================================================
// GET NYLON PAY TRANSACTION STATUS
// ==================================================

export async function getNylonPayStatus(
  reference,
  identifierType = "reference"
) {
  const identifier = getIdentifier(
    reference,
    identifierType
  );

  const client = getNylonPayClient();

  const lookup =
    identifierType === "id"
      ? { id: identifier }
      : { reference: identifier };

  const result = await client.getStatus(
    lookup
  );

  return getResultValue(
    result,
    "status verification"
  );
}

// ==================================================
// VERIFY NYLON PAY WEBHOOK SIGNATURE
// Uses the original raw request body
// ==================================================

export async function verifyNylonPayWebhookSignature({
  payload,
  signature,
}) {
  if (!payload || !signature) {
    return false;
  }

  const { apiSecret } = requireNylonPayConfig();

  // Accept only the original raw request body.
  if (
    !Buffer.isBuffer(payload) &&
    typeof payload !== "string"
  ) {
    return false;
  }

  const rawPayload = Buffer.isBuffer(payload)
    ? payload.toString("utf8")
    : payload;

  if (!rawPayload) {
    return false;
  }

  const client = getNylonPayClient();

  const verification =
    await client.verifyWebhookSignature({
      payload: rawPayload,
      signature: String(signature),
      secret: apiSecret,
    });

  return verification === true;
}
