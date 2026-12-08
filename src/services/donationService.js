
// ==================================================
// THE WEB INITIATIVE LTD
// DONATION PAYMENT SERVICE
// Nylon Pay + PayPal
// ==================================================

// --------------------------------------------------
// API CONFIGURATION
// --------------------------------------------------

const API_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");

// --------------------------------------------------
// RESPONSE HANDLER
// --------------------------------------------------

async function parseResponse(response) {
  const result = await response.json().catch(() => ({}));

  if (!response.ok || result.success === false) {
    throw new Error(
      result.message ||
        result.error ||
        `Payment server returned error ${response.status}.`
    );
  }

  return result;
}

// --------------------------------------------------
// EXTRACT CHECKOUT URL
// --------------------------------------------------

function extractCheckoutUrl(result) {
  return (
    result?.checkoutUrl ||
    result?.checkout_url ||
    result?.data?.checkoutUrl ||
    result?.data?.checkout_url ||
    null
  );
}

// --------------------------------------------------
// VALIDATE CHECKOUT URL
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

  return parsedUrl.toString();
}

// --------------------------------------------------
// CREATE DONATION CHECKOUT
// --------------------------------------------------

export async function createDonationCheckout(data) {
  // Check backend configuration.
  if (!API_URL) {
    throw new Error(
      "Backend API URL is not configured. Check VITE_API_URL."
    );
  }

  // Validate donation information.
  if (!data || typeof data !== "object") {
    throw new Error("Donation information is missing.");
  }

  // Only support the selected online payment providers.
  if (!["card", "paypal"].includes(data.paymentMethod)) {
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

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Please enter a valid donation amount.");
  }

  const currency = String(data.currency || "")
    .trim()
    .toUpperCase();

  if (currency !== "USD") {
    throw new Error(
      "Online donations must use USD."
    );
  }

  // Prepare the request.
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

    cause: data.cause || "General donation",
    gift: data.gift || data.cause || "General donation",

    frequency: "one-time",

    paymentMethod: data.paymentMethod,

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

    // Extract checkout URL from supported response formats.
    const checkoutUrl = validateCheckoutUrl(
      extractCheckoutUrl(result)
    );

    // Extract donation reference.
    const reference =
      result?.reference ||
      result?.data?.reference ||
      result?.donation?.reference ||
      result?.data?.donation?.reference ||
      null;

    return {
      ...result,
      checkoutUrl,
      reference,
    };
  } catch (error) {
    console.error(
      "Donation checkout request failed:",
      error
    );

    if (error instanceof TypeError) {
      throw new Error(
        "Cannot connect to the payment server. Please check your internet connection or try again."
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

  if (!reference || !String(reference).trim()) {
    throw new Error(
      "Donation reference is missing."
    );
  }

  try {
    const response = await fetch(
      `${API_URL}/api/payments/status/${encodeURIComponent(
        String(reference).trim()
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
      "Payment status request failed:",
      error
    );

    if (error instanceof TypeError) {
      throw new Error(
        "Cannot connect to the payment server."
      );
    }

    throw error;
  }
}
