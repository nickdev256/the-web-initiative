
const API_BASE_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");

// ==================================================
// API REQUEST HELPER
// ==================================================

async function apiRequest(endpoint, options = {}) {
  let response;

  try {
    response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    });
  } catch (error) {
    console.error("Donation API connection error:", error);

    throw new Error(
      "Unable to connect to the donation server. Please try again."
    );
  }

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }

  if (!response.ok || data?.success === false) {
    console.error("Donation API error:", {
      status: response.status,
      response: data,
    });

    throw new Error(
      data?.message ||
      data?.error ||
      `Payment request failed (${response.status}). Please try again.`
    );
  }

  return data;
}

// ==================================================
// VALIDATION HELPERS
// ==================================================

function validateCheckoutUrl(url) {
  if (typeof url !== "string" || !url.trim()) {
    throw new Error(
      "The payment provider did not return a checkout URL."
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("The payment checkout URL is invalid.");
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(
      "The payment provider returned an insecure checkout URL."
    );
  }

  return parsedUrl.toString();
}

// ==================================================
// CREATE DONATION CHECKOUT
//
// Supported payment methods:
// 1. card   - Nylon Pay Visa / Mastercard
// 2. paypal - PayPal
//
// Currency: USD
// Frequency: One-time only
// ==================================================

export async function createDonationCheckout(donation) {
  if (!donation || typeof donation !== "object") {
    throw new Error("Donation details are missing.");
  }

  const {
    donorName,
    email,
    phone,
    addressLine1,
    addressLine2,
    city,
    state,
    postalCode,
    amount,
    currency = "USD",
    cause,
    gift,
    paymentMethod,
    message,
  } = donation;

  // ----------------------------------------------
  // VALIDATE DONOR DETAILS
  // ----------------------------------------------

  if (!donorName?.trim()) {
    throw new Error("Please enter your full name.");
  }

  if (!email?.trim()) {
    throw new Error("Please enter your email address.");
  }

  const cleanEmail = email.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Please enter a valid email address.");
  }

  // ----------------------------------------------
  // VALIDATE AMOUNT AND CURRENCY
  // ----------------------------------------------

  const donationAmount = Number(amount);

  if (
    !Number.isFinite(donationAmount) ||
    donationAmount < 0.5
  ) {
    throw new Error(
      "The minimum online donation is USD 0.50."
    );
  }

  if (donationAmount > 1000000) {
    throw new Error(
      "The donation amount exceeds the allowed limit."
    );
  }

  if (String(currency).toUpperCase() !== "USD") {
    throw new Error(
      "Online donations through card and PayPal must use USD."
    );
  }

  // ----------------------------------------------
  // VALIDATE PAYMENT METHOD
  // ----------------------------------------------

  const cleanPaymentMethod = String(paymentMethod || "")
    .trim()
    .toLowerCase();

  if (!["card", "paypal"].includes(cleanPaymentMethod)) {
    throw new Error(
      "Please select Visa/Mastercard or PayPal."
    );
  }

  // ----------------------------------------------
  // PREPARE DONATION PAYLOAD
  // ----------------------------------------------

  const payload = {
    donorName: donorName.trim(),
    email: cleanEmail,
    phone: phone?.trim() || "",

    addressLine1: addressLine1?.trim() || "",
    addressLine2: addressLine2?.trim() || "",
    city: city?.trim() || "",
    state: state?.trim() || "",
    postalCode: postalCode?.trim() || "",

    amount: donationAmount,
    currency: "USD",

    cause: cause || gift || "",
    gift: gift || "",
    frequency: "one-time",

    paymentMethod: cleanPaymentMethod,
    message: message?.trim() || "",
  };

  // ----------------------------------------------
  // REQUEST CHECKOUT FROM BACKEND
  // ----------------------------------------------

  const result = await apiRequest("/api/payments/checkout", {
    method: "POST",
    body: JSON.stringify(payload),
  });

  // ----------------------------------------------
  // EXTRACT PROVIDER CHECKOUT URL
  // ----------------------------------------------

  const checkoutUrl =
    result?.checkoutUrl ||
    result?.data?.checkoutUrl;

  if (!checkoutUrl) {
    console.error(
      "Payment provider response did not contain checkoutUrl:",
      result
    );

    throw new Error(
      "The server did not return a payment checkout URL."
    );
  }

  const validatedCheckoutUrl =
    validateCheckoutUrl(checkoutUrl);

  // Log the provider and hostname only.
  // Never log the complete checkout URL.
  let checkoutHost = "Unknown";

  try {
    checkoutHost = new URL(validatedCheckoutUrl).hostname;
  } catch {
    // URL was already validated above.
  }

  console.info("Donation checkout initialized:", {
    paymentMethod: cleanPaymentMethod,
    provider:
      cleanPaymentMethod === "card"
        ? "Nylon Pay"
        : "PayPal",
    checkoutHost,
    reference: result?.reference || null,
  });

  return {
    ...result,
    checkoutUrl: validatedCheckoutUrl,
  };
}

// ==================================================
// GET DONATION PAYMENT STATUS
// ==================================================

export async function getDonationPaymentStatus(reference) {
  if (!reference?.trim()) {
    throw new Error("A donation reference is required.");
  }

  return apiRequest(
    `/api/payments/status/${encodeURIComponent(reference.trim())}`,
    {
      method: "GET",
    }
  );
}

// Backward-compatible export if another component
// still imports getDonationStatus.
export const getDonationStatus =
  getDonationPaymentStatus;
