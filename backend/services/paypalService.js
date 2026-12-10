
import { timedFetch } from "../utils/helpers.js";

// ==================================================
// PAYPAL CONFIGURATION
// ==================================================

const PAYPAL_BASE_URL = (
  process.env.PAYPAL_BASE_URL ||
  "https://api-m.sandbox.paypal.com"
).replace(/\/+$/, "");

const SUPPORTED_CURRENCY = "USD";

function requirePaypalConfig() {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error(
      "PayPal credentials are missing. Check your backend environment variables."
    );
  }

  return { clientId, clientSecret };
}

function getRequiredUrl(value, name) {
  if (!value) {
    throw new Error(`${name} is missing.`);
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }

  if (
    process.env.NODE_ENV === "production" &&
    parsedUrl.protocol !== "https:"
  ) {
    throw new Error(`${name} must use HTTPS in production.`);
  }

  return parsedUrl.toString().replace(/\/+$/, "");
}

function validateAmount(value) {
  const amount = Number(value);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isInteger(Math.round(amount * 100))
  ) {
    throw new Error("Invalid PayPal donation amount.");
  }

  return Number(amount.toFixed(2));
}

function validateCurrency(value) {
  const currency = String(value || SUPPORTED_CURRENCY)
    .trim()
    .toUpperCase();

  if (currency !== SUPPORTED_CURRENCY) {
    throw new Error("PayPal donations must use USD.");
  }

  return currency;
}

async function readResponse(response) {
  const text = await response.text();

  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("PayPal returned an invalid response.");
  }
}

// ==================================================
// GET PAYPAL ACCESS TOKEN
// ==================================================

async function getPaypalAccessToken() {
  const { clientId, clientSecret } = requirePaypalConfig();

  const credentials = Buffer.from(
    `${clientId}:${clientSecret}`
  ).toString("base64");

  const response = await timedFetch(
    `${PAYPAL_BASE_URL}/v1/oauth2/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    }
  );

  const data = await readResponse(response);

  if (!response.ok || !data.access_token) {
    console.error("PayPal authentication failed:", {
      status: response.status,
      message:
        data.error_description ||
        data.error ||
        "Authentication failed.",
    });

    throw new Error("Unable to authenticate with PayPal.");
  }

  return data.access_token;
}

// ==================================================
// CREATE PAYPAL DONATION CHECKOUT
// ==================================================

export async function createPaypalOrder(donation) {
  if (!donation?.reference || !donation?.id) {
    throw new Error(
      "Donation reference or ID is missing."
    );
  }

  const frontendUrl = getRequiredUrl(
    process.env.FRONTEND_URL,
    "FRONTEND_URL"
  );

  const backendUrl = getRequiredUrl(
    process.env.BACKEND_URL,
    "BACKEND_URL"
  );

  const amount = validateAmount(donation.amount);
  const currency = validateCurrency(donation.currency);

  const accessToken = await getPaypalAccessToken();

  const description = String(
    donation.cause ||
      "Donation to The Web Initiative Limited"
  ).trim().slice(0, 127);

  const response = await timedFetch(
    `${PAYPAL_BASE_URL}/v2/checkout/orders`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "PayPal-Request-Id": `donation-${donation.reference}`,
      },
      body: JSON.stringify({
        intent: "CAPTURE",

        purchase_units: [
          {
            reference_id: String(donation.reference),
            custom_id: String(donation.id),
            invoice_id: String(donation.reference),

            description,

            amount: {
              currency_code: currency,
              value: amount.toFixed(2),
            },
          },
        ],

        payment_source: {
          paypal: {
            experience_context: {
              brand_name: "THE WEB INITIATIVE LIMITED",
              user_action: "PAY_NOW",

              return_url:
                `${backendUrl}/api/payments/paypal/return`,

              cancel_url:
                `${frontendUrl}/donate?payment=cancelled`,
            },
          },
        },
      }),
    }
  );

  const data = await readResponse(response);

  if (!response.ok) {
    console.error("PayPal order creation failed:", {
      status: response.status,
      details: data,
    });

    throw new Error("Unable to create PayPal checkout.");
  }

  const approvalLink = data.links?.find(
    (link) =>
      link.rel === "payer-action" ||
      link.rel === "approve"
  );

  if (!data.id || !approvalLink?.href) {
    throw new Error(
      "PayPal did not return a valid checkout URL."
    );
  }

  let checkoutUrl;

  try {
    checkoutUrl = new URL(approvalLink.href);
  } catch {
    throw new Error(
      "PayPal returned an invalid checkout URL."
    );
  }

  if (checkoutUrl.protocol !== "https:") {
    throw new Error(
      "PayPal returned an insecure checkout URL."
    );
  }

  console.log("PAYPAL CHECKOUT CREATED:", {
    orderId: data.id,
    donationReference: donation.reference,
    currency,
    amount,
  });

  return {
    orderId: data.id,
    checkoutUrl: checkoutUrl.toString(),
  };
}

// ==================================================
// CAPTURE APPROVED PAYPAL PAYMENT
// ==================================================

export async function capturePaypalOrder(orderId) {
  if (!orderId) {
    throw new Error("PayPal order ID is missing.");
  }

  const accessToken = await getPaypalAccessToken();

  const response = await timedFetch(
    `${PAYPAL_BASE_URL}/v2/checkout/orders/${encodeURIComponent(
      orderId
    )}/capture`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "PayPal-Request-Id": `capture-${orderId}`,
      },
      body: JSON.stringify({}),
    }
  );

  const data = await readResponse(response);

  if (!response.ok) {
    console.error("PayPal capture failed:", {
      status: response.status,
      details: data,
    });

    throw new Error("Unable to capture PayPal payment.");
  }

  const purchaseUnit = data.purchase_units?.[0];

  const capture =
    purchaseUnit?.payments?.captures?.[0];

  if (!capture) {
    throw new Error(
      "PayPal did not return payment capture details."
    );
  }

  return {
    orderId: data.id,
    status: capture.status,
    captureId: capture.id,
    amount: capture.amount?.value,
    currency: capture.amount?.currency_code,
    donationId: purchaseUnit.custom_id,
    reference: purchaseUnit.reference_id,
  };
}

// ==================================================
// VERIFY PAYPAL WEBHOOK
// ==================================================

export async function verifyPaypalWebhook(
  headers,
  webhookEvent
) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;

  if (!webhookId) {
    throw new Error(
      "PAYPAL_WEBHOOK_ID is missing from backend environment variables."
    );
  }

  const requiredHeaders = [
    "paypal-auth-algo",
    "paypal-cert-url",
    "paypal-transmission-id",
    "paypal-transmission-sig",
    "paypal-transmission-time",
  ];

  for (const header of requiredHeaders) {
    if (!headers?.[header]) {
      return false;
    }
  }

  const accessToken = await getPaypalAccessToken();

  const response = await timedFetch(
    `${PAYPAL_BASE_URL}/v1/notifications/verify-webhook-signature`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        auth_algo: headers["paypal-auth-algo"],
        cert_url: headers["paypal-cert-url"],
        transmission_id:
          headers["paypal-transmission-id"],
        transmission_sig:
          headers["paypal-transmission-sig"],
        transmission_time:
          headers["paypal-transmission-time"],
        webhook_id: webhookId,
        webhook_event: webhookEvent,
      }),
    }
  );

  const data = await readResponse(response);

  if (!response.ok) {
    console.error("PayPal webhook verification failed:", {
      status: response.status,
      details: data,
    });

    return false;
  }

  return data.verification_status === "SUCCESS";
}
