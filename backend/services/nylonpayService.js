
import { createNylonPay } from "@nile-squad/nylonpay-ts";

// ==================================================
// NYLON PAY CONFIGURATION
// ==================================================

const DEFAULT_BASE_URL = "https://api.nylonpay.com/api/services";
const SUPPORTED_CURRENCY = "USD";

// SDK minimum: 500 smallest currency units.
// USD cents interpretation must be confirmed by Nylon Pay.
const MINIMUM_AMOUNT_MINOR_UNITS = 500;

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
    baseUrl: process.env.NYLONPAY_BASE_URL || DEFAULT_BASE_URL,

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

  if (result.value === undefined || result.value === null) {
    throw new Error(
      `Nylon Pay ${operation} returned an empty response.`
    );
  }

  return result.value;
}

function cleanText(value, fallback = "") {
  return String(value ?? fallback).trim();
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
    amount <= 0 ||
    !Number.isSafeInteger(Math.round(amount * 100))
  ) {
    throw new Error(
      "A valid donation amount is required."
    );
  }

  return amount;
}

// ==================================================
// USD AMOUNT CONVERSION
// ==================================================

function convertUsdToMinorUnits(amount) {
  const minorUnits = Math.round(Number(amount) * 100);

  if (
    !Number.isSafeInteger(minorUnits) ||
    minorUnits < MINIMUM_AMOUNT_MINOR_UNITS
  ) {
    throw new Error(
      "Donation amount is below the supported Nylon Pay minimum."
    );
  }

  return minorUnits;
}

// ==================================================
// VALIDATION HELPERS
// ==================================================

function validateEmail(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(
      "A valid customer email is required for card checkout."
    );
  }

  return email;
}

function validateCheckoutUrl(url) {
  if (typeof url !== "string" || !url.trim()) {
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
// VISA / MASTERCARD HOSTED CHECKOUT
// ==================================================

export async function createNylonPayCheckout(donation) {
  const donationAmount = validateDonation(donation);

  const currency = cleanText(
    donation.currency,
    SUPPORTED_CURRENCY
  ).toUpperCase();

  if (currency !== SUPPORTED_CURRENCY) {
    throw new Error(
      "Nylon Pay card donations must use USD."
    );
  }

  const amount = convertUsdToMinorUnits(donationAmount);

  const customerEmail = validateEmail(
    cleanText(donation.email).toLowerCase()
  );

  const customerName = cleanText(
    donation.full_name ||
    donation.donor_name ||
    donation.donorName,
    "Donor"
  );

  const customerPhone = cleanText(donation.phone);

  const description = cleanText(
    donation.cause,
    "Donation to The Web Initiative Limited"
  ).slice(0, 127);

  const donationReference = String(donation.reference);

  const client = getNylonPayClient();

  // ==================================================
  // CREATE HOSTED INVOICE
  // ==================================================

  const invoiceInput = {
    amount,
    currency,
    customerEmail,
    customerName,

    description:
      `Donation ${donationReference} - ${description}`,

    merchantReference: donationReference,

    items: [
      {
        name: `Donation - ${description}`,
        quantity: 1,
        unitPrice: amount,
      },
    ],

    metadata: {
      donationId: String(donation.id),
      donationReference,
      organization: "The Web Initiative Ltd",
    },
  };

  if (customerPhone) {
    invoiceInput.customerPhone = customerPhone;
  }

  console.log("NYLON PAY INVOICE REQUEST:", {
    currency,
    amount,
    donationAmountUsd: donationAmount,
    customerEmail,
    merchantReference: donationReference,
  });

  const result = await client.createInvoice(invoiceInput);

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

  // ==================================================
  // VALIDATE CHECKOUT URL
  // ==================================================

  const checkoutUrl = validateCheckoutUrl(invoice.url);

  // ==================================================
  // IDENTIFY NYLON PAY INVOICE
  // ==================================================

  let providerReference = null;
  let providerReferenceType = null;

  if (invoice.reference && String(invoice.reference).trim()) {
    providerReference = String(invoice.reference);
    providerReferenceType = "reference";
  } else if (invoice.id || invoice.invoiceId) {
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

  // ==================================================
  // CHECKOUT DIAGNOSTICS
  // ==================================================

  console.log("NYLON PAY CHECKOUT CREATED:", {
    provider: "nylonpay",
    invoiceId: invoice.id || null,
    invoiceReference: invoice.reference || null,
    providerReferenceType,
    checkoutHost: new URL(checkoutUrl).hostname,
    currency,
    amountInMinorUnits: amount,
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

  const result = await client.getTransaction(lookup);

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

  const result = await client.getStatus(lookup);

  return getResultValue(
    result,
    "status verification"
  );
}

// ==================================================
// VERIFY NYLON PAY WEBHOOK SIGNATURE
// ==================================================

export async function verifyNylonPayWebhookSignature({
  payload,
  signature,
}) {
  if (!payload || !signature) {
    return false;
  }

  const { apiSecret } = requireNylonPayConfig();

  if (
    !Buffer.isBuffer(payload) &&
    typeof payload !== "string" &&
    !(payload instanceof Uint8Array)
  ) {
    return false;
  }

  const rawPayload =
    typeof payload === "string"
      ? payload
      : Buffer.from(payload).toString("utf8");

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
