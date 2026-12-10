
// ==================================================
// THE WEB INITIATIVE LTD
// DONATION PAYMENT SERVICE
// ObPay - Visa / Mastercard
// PayPal - International payments
// ==================================================

// --------------------------------------------------
// API CONFIGURATION
// --------------------------------------------------

const API_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");

// --------------------------------------------------
// RESPONSE HELPERS
// --------------------------------------------------

function extractReference(result) {
  return (
    result?.reference ||
    result?.data?.reference ||
    result?.donation?.reference ||
    result?.data?.donation?.reference ||
    null
  );
}

function createPaymentError(message, details = {}) {
  const error = new Error(message);

  error.reference = details.reference || null;
  error.paymentStatus = details.paymentStatus || null;
  error.responseData = details.responseData || null;
  error.httpStatus = details.httpStatus || null;

  return error;
}

async function parseResponse(response) {
  const result = await response.json().catch(() => ({}));

  if (!response.ok || result.success === false) {
    throw createPaymentError(
      result.message ||
        result.error ||
        `Payment server returned error ${response.status}.`,
      {
        reference: extractReference(result),
        paymentStatus:
          result.paymentStatus ||
          result.payment_status ||
          result.status ||
          null,
        responseData: result,
        httpStatus: response.status,
      }
    );
  }

  return result;
}

// --------------------------------------------------
// CHECKOUT URL VALIDATION
// --------------------------------------------------

function validateCheckoutUrl(url) {
  if (!url) {
    throw new Error(
      "The payment server did not return a checkout link."
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(
      "The payment server returned an invalid checkout link."
    );
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(
      "The checkout link must use a secure HTTPS connection."
    );
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw new Error(
      "The payment server returned an unsafe checkout link."
    );
  }

  return parsedUrl.toString();
}

// --------------------------------------------------
// CREATE DONATION CHECKOUT
// --------------------------------------------------

export async function createDonationCheckout(data) {
  if (!API_URL) {
    throw new Error(
      "Backend API URL is not configured. Check VITE_API_URL."
    );
  }

  if (!data || typeof data !== "object") {
    throw new Error("Donation information is missing.");
  }

  const paymentMethod = String(
    data.paymentMethod || ""
  ).trim().toLowerCase();

  if (!["card", "paypal"].includes(paymentMethod)) {
    throw new Error(
      "Please select Visa/Mastercard or PayPal."
    );
  }

  if (!data.donorName?.trim()) {
    throw new Error("Donor name is required.");
  }

  if (!data.email?.trim()) {
    throw new Error("Donor email is required.");
  }

  const amount = Number(data.amount);

  if (
    !Number.isFinite(amount) ||
    amount < 0.50 ||
    amount > 1000000 ||
    Math.round(amount * 100) !== amount * 100
  ) {
    throw new Error(
      "Please enter a valid donation amount. The minimum online donation is USD 0.50."
    );
  }

  const currency = String(data.currency || "")
    .trim()
    .toUpperCase();

  if (currency !== "USD") {
    throw new Error(
      "Online donations must use USD."
    );
  }

  // One-time, or monthly (paid with PayPal; Visa / Mastercard is one-time)
  const frequency =
    String(data.frequency || "one-time").trim().toLowerCase() === "monthly"
      ? "monthly"
      : "one-time";

  if (frequency === "monthly" && paymentMethod !== "paypal") {
    throw new Error(
      "Monthly gifts can be paid with PayPal or Bank Transfer. Visa / Mastercard gifts are one-time."
    );
  }

  const donationPayload = {
    donorName: data.donorName.trim(),
    email: data.email.trim(),
    phone: data.phone || "",

    addressLine1: data.addressLine1 || "",
    addressLine2: data.addressLine2 || "",
    city: data.city || "",
    state: data.state || "",
    postalCode: data.postalCode || "",

    amount: Number(amount.toFixed(2)),
    currency: "USD",

    cause:
      data.cause ||
      data.gift ||
      "General donation",

    gift:
      data.gift ||
      data.cause ||
      "General donation",

    frequency,
    paymentMethod,

    message: data.message || "",
  };

  try {
    const response = await fetch(
      `${API_URL}/api/payments/checkout`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },

        body: JSON.stringify(donationPayload),
      }
    );

    const result = await parseResponse(response);

    const reference = extractReference(result);

    const checkoutUrl = validateCheckoutUrl(
      result?.checkoutUrl ||
        result?.checkout_url ||
        result?.data?.checkoutUrl ||
        result?.data?.checkout_url
    );

    return {
      ...result,
      checkoutUrl,
      reference,
      provider:
        result.provider ||
        (paymentMethod === "paypal" ? "paypal" : "obpay"),
    };

  } catch (error) {
    console.error(
      `${paymentMethod} donation checkout failed:`,
      error
    );

    if (error.reference || error.paymentStatus) {
      throw error;
    }

    if (error instanceof TypeError) {
      throw createPaymentError(
        "We could not confirm the checkout request. Please do not submit another donation immediately. If a payment reference was displayed, use it to check the payment status."
      );
    }

    throw error;
  }
}

// --------------------------------------------------
// CHECK DONATION PAYMENT STATUS
// --------------------------------------------------

export async function getDonationPaymentStatus(reference) {
  if (!API_URL) {
    throw new Error(
      "Backend API URL is not configured. Check VITE_API_URL."
    );
  }

  const cleanReference = String(reference || "").trim();

  if (!cleanReference) {
    throw new Error("Donation reference is missing.");
  }

  try {
    const response = await fetch(
      `${API_URL}/api/payments/status/${encodeURIComponent(
        cleanReference
      )}`,
      {
        method: "GET",

        headers: {
          Accept: "application/json",
        },

        cache: "no-store",
      }
    );

    const result = await parseResponse(response);

    if (result.success !== true) {
      throw new Error(
        result.message ||
          "Unable to check donation payment status."
      );
    }

    return result;

  } catch (error) {
    console.error(
      "Donation payment status request failed:",
      error
    );

    if (error instanceof TypeError) {
      throw new Error(
        "Cannot connect to the payment server. Please check your internet connection."
      );
    }

    throw error;
  }
}
