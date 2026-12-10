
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

// ==================================================
// MONTHLY DONATIONS (PAYPAL SUBSCRIPTIONS)
// ==================================================
//
// A monthly gift is a PayPal subscription. All subscriptions use one
// monthly billing plan; each donor's subscription sets its own price
// (PayPal's plan override), so any amount works without a plan per amount.
//
// The product and plan are found by name, or created the first time they
// are needed. To skip that lookup, set PAYPAL_MONTHLY_PLAN_ID in the
// backend environment (the id is printed to the log when the plan is made).

const MONTHLY_PRODUCT_NAME = "The Web Initiative Monthly Donation";
const MONTHLY_PLAN_NAME = "Monthly donation (USD)";

let monthlyPlanPromise = null;

async function paypalApi(path, { method = "GET", body, requestId } = {}) {
  const accessToken = await getPaypalAccessToken();

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  if (requestId) headers["PayPal-Request-Id"] = requestId;

  const response = await timedFetch(`${PAYPAL_BASE_URL}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const data = await readResponse(response);

  if (!response.ok) {
    console.error("PayPal request failed:", {
      path,
      status: response.status,
      details: data,
    });

    const error = new Error(`PayPal request failed (${response.status}).`);
    error.httpStatus = response.status;
    throw error;
  }

  return data;
}

async function findMonthlyProductId() {
  if (process.env.PAYPAL_PRODUCT_ID) return process.env.PAYPAL_PRODUCT_ID;

  for (let page = 1; page <= 10; page += 1) {
    const data = await paypalApi(
      `/v1/catalogs/products?page_size=20&page=${page}&total_required=true`
    );

    const match = (data.products || []).find(
      (product) => product.name === MONTHLY_PRODUCT_NAME
    );

    if (match) return match.id;
    if (!data.total_pages || page >= data.total_pages) break;
  }

  const product = await paypalApi("/v1/catalogs/products", {
    method: "POST",
    requestId: "twi-monthly-donation-product",
    body: {
      name: MONTHLY_PRODUCT_NAME,
      description: "Monthly donation to The Web Initiative Ltd",
      type: "SERVICE",
      category: "CHARITY",
    },
  });

  console.log("PAYPAL MONTHLY PRODUCT CREATED:", product.id);
  return product.id;
}

async function findOrCreateMonthlyPlan() {
  const productId = await findMonthlyProductId();

  for (let page = 1; page <= 10; page += 1) {
    const data = await paypalApi(
      `/v1/billing/plans?product_id=${encodeURIComponent(productId)}` +
        `&page_size=20&page=${page}&total_required=true`
    );

    const match = (data.plans || []).find(
      (plan) => plan.name === MONTHLY_PLAN_NAME && plan.status === "ACTIVE"
    );

    if (match) return match.id;
    if (!data.total_pages || page >= data.total_pages) break;
  }

  const plan = await paypalApi("/v1/billing/plans", {
    method: "POST",
    requestId: `twi-monthly-donation-plan-${productId}`,
    body: {
      product_id: productId,
      name: MONTHLY_PLAN_NAME,
      description: "Monthly donation; each donor's subscription sets the amount.",
      status: "ACTIVE",
      billing_cycles: [
        {
          frequency: { interval_unit: "MONTH", interval_count: 1 },
          tenure_type: "REGULAR",
          sequence: 1,
          total_cycles: 0,
          pricing_scheme: {
            fixed_price: { value: "1.00", currency_code: SUPPORTED_CURRENCY },
          },
        },
      ],
      payment_preferences: {
        auto_bill_outstanding: true,
        setup_fee_failure_action: "CANCEL",
        payment_failure_threshold: 3,
      },
    },
  });

  console.log(
    "PAYPAL MONTHLY PLAN CREATED. Set PAYPAL_MONTHLY_PLAN_ID to skip the lookup:",
    plan.id
  );

  return plan.id;
}

export async function getMonthlyDonationPlanId() {
  if (process.env.PAYPAL_MONTHLY_PLAN_ID) {
    return process.env.PAYPAL_MONTHLY_PLAN_ID;
  }

  if (!monthlyPlanPromise) {
    monthlyPlanPromise = findOrCreateMonthlyPlan().catch((error) => {
      monthlyPlanPromise = null;
      throw error;
    });
  }

  return monthlyPlanPromise;
}

// --------------------------------------------------
// CREATE A MONTHLY SUBSCRIPTION FOR ONE DONOR
// --------------------------------------------------

export async function createPaypalSubscription(donation) {
  if (!donation?.reference || !donation?.id) {
    throw new Error("Donation reference or ID is missing.");
  }

  const frontendUrl = getRequiredUrl(process.env.FRONTEND_URL, "FRONTEND_URL");
  const backendUrl = getRequiredUrl(process.env.BACKEND_URL, "BACKEND_URL");

  const amount = validateAmount(donation.amount);
  const currency = validateCurrency(donation.currency);
  const planId = await getMonthlyDonationPlanId();

  const nameParts = String(donation.donorName || "").trim().split(/\s+/);
  const givenName = nameParts.shift() || "Donor";
  const surname = nameParts.join(" ");

  const data = await paypalApi("/v1/billing/subscriptions", {
    method: "POST",
    requestId: `subscription-${donation.reference}`,
    body: {
      plan_id: planId,
      custom_id: String(donation.id),

      // This donor's monthly amount
      plan: {
        billing_cycles: [
          {
            sequence: 1,
            total_cycles: 0,
            pricing_scheme: {
              fixed_price: {
                value: amount.toFixed(2),
                currency_code: currency,
              },
            },
          },
        ],
      },

      subscriber: {
        name: {
          given_name: givenName.slice(0, 140),
          ...(surname ? { surname: surname.slice(0, 140) } : {}),
        },
        ...(donation.email ? { email_address: String(donation.email) } : {}),
      },

      application_context: {
        brand_name: "THE WEB INITIATIVE LIMITED",
        shipping_preference: "NO_SHIPPING",
        user_action: "SUBSCRIBE_NOW",
        return_url: `${backendUrl}/api/payments/paypal/subscription/return`,
        cancel_url: `${frontendUrl}/donate?payment=cancelled`,
      },
    },
  });

  const approvalLink = data.links?.find((link) => link.rel === "approve");

  if (!data.id || !approvalLink?.href) {
    throw new Error("PayPal did not return a valid subscription approval URL.");
  }

  const checkoutUrl = new URL(approvalLink.href);

  if (checkoutUrl.protocol !== "https:") {
    throw new Error("PayPal returned an insecure subscription URL.");
  }

  console.log("PAYPAL SUBSCRIPTION CREATED:", {
    subscriptionId: data.id,
    donationReference: donation.reference,
    currency,
    amount,
  });

  return {
    subscriptionId: data.id,
    checkoutUrl: checkoutUrl.toString(),
  };
}

// --------------------------------------------------
// READ A SUBSCRIPTION (status and last payment)
// --------------------------------------------------

export async function getPaypalSubscription(subscriptionId) {
  const cleanId = String(subscriptionId || "").trim();

  if (!cleanId) {
    throw new Error("PayPal subscription ID is missing.");
  }

  const data = await paypalApi(
    `/v1/billing/subscriptions/${encodeURIComponent(cleanId)}`
  );

  const lastPayment = data.billing_info?.last_payment;

  return {
    subscriptionId: data.id,
    status: String(data.status || "").toUpperCase(),
    donationId: data.custom_id,
    lastPayment: lastPayment
      ? {
          amount: lastPayment.amount?.value,
          currency: lastPayment.amount?.currency_code,
          time: lastPayment.time,
        }
      : null,
  };
}
