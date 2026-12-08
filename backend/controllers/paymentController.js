
import { supabase } from "../config/supabase.js";

import {
  createNylonPayCheckout,
  verifyNylonPayTransaction,
  verifyNylonPayWebhookSignature,
} from "../services/nylonpayService.js";

import {
  createPaypalOrder,
  capturePaypalOrder,
  verifyPaypalWebhook,
} from "../services/paypalService.js";

// ==================================================
// CONFIGURATION
// ==================================================

const FRONTEND_URL = (
  process.env.FRONTEND_URL || "http://localhost:5173"
).replace(/\/+$/, "");

const ALLOWED_METHODS = ["card", "paypal"];

const MAX_DONATION_AMOUNT = 1000000;

// ==================================================
// GENERAL HELPERS
// ==================================================

function createReference() {
  return `TWI-${Date.now()}-${Math.random()
    .toString(36)
    .substring(2, 8)
    .toUpperCase()}`;
}

function redirectToDonation(status, reference = "") {
  const url = new URL("/donate", FRONTEND_URL);

  url.searchParams.set("payment", status);

  if (reference) {
    url.searchParams.set("reference", reference);
  }

  return url.toString();
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeStatus(status) {
  const value = String(status || "")
    .trim()
    .toLowerCase();

  if (
    ["success", "successful", "completed", "paid"].includes(value)
  ) {
    return "success";
  }

  if (
    ["failed", "failure", "declined", "cancelled", "canceled"].includes(value)
  ) {
    return "failed";
  }

  if (
    ["pending", "processing", "initiated", "on_hold", "on-hold"].includes(value)
  ) {
    return "pending";
  }

  return value;
}

// ==================================================
// DATABASE HELPERS
// ==================================================

async function findDonationById(id) {
  const { data, error } = await supabase
    .from("donations")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

async function findDonationByReference(reference) {
  const { data, error } = await supabase
    .from("donations")
    .select("*")
    .eq("reference", reference)
    .maybeSingle();

  if (error) throw error;

  return data;
}

async function findDonationByProviderReference(reference) {
  const { data, error } = await supabase
    .from("donations")
    .select("*")
    .eq("provider_reference", reference)
    .maybeSingle();

  if (error) throw error;

  return data;
}

async function findDonationForNylon(reference) {
  return (
    (await findDonationByReference(reference)) ||
    (await findDonationByProviderReference(reference))
  );
}

async function saveProviderReference(donationId, providerReference) {
  if (!providerReference) {
    throw new Error("Payment provider reference is missing.");
  }

  const { error } = await supabase
    .from("donations")
    .update({
      provider_reference: String(providerReference),
    })
    .eq("id", donationId);

  if (error) throw error;
}

async function markDonationPaid(id, paymentNote = "") {
  const { error } = await supabase
    .from("donations")
    .update({
      payment_status: "paid",
      status: "completed",
      payment_note: paymentNote,
      paid_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("payment_status", "pending");

  if (error) throw error;
}

async function markDonationFailed(id, paymentNote = "") {
  const { error } = await supabase
    .from("donations")
    .update({
      payment_status: "failed",
      status: "cancelled",
      payment_note: paymentNote,
    })
    .eq("id", id)
    .eq("payment_status", "pending");

  if (error) throw error;
}

// ==================================================
// 1. CREATE DONATION CHECKOUT
// POST /api/payments/checkout
//
// card   - Nylon Pay hosted card checkout (USD)
// paypal - PayPal checkout (USD)
// ==================================================

export async function createCheckout(req, res) {
  let donationId = null;

  try {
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
      frequency = "one-time",
      paymentMethod,
      message,
    } = req.body || {};

    const cleanName = String(donorName || "").trim();

    const cleanEmail = String(email || "")
      .trim()
      .toLowerCase();

    const cleanPhone = String(phone || "").trim();

    const cleanCause = String(cause || gift || "").trim();

    const cleanMessage = String(message || "").trim();

    const cleanCurrency = String(currency || "")
      .trim()
      .toUpperCase();

    const cleanPaymentMethod = String(paymentMethod || "")
      .trim()
      .toLowerCase();

    const cleanFrequency = String(frequency || "one-time")
      .trim()
      .toLowerCase();

    const donationAmount = Number(amount);

    // ----------------------------------------------
    // VALIDATION
    // ----------------------------------------------

    if (
      !cleanName ||
      !cleanEmail ||
      !cleanCause ||
      !cleanPaymentMethod ||
      !Number.isFinite(donationAmount) ||
      donationAmount <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required donation details.",
      });
    }

    if (!validEmail(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    if (donationAmount > MAX_DONATION_AMOUNT) {
      return res.status(400).json({
        success: false,
        message: "The donation amount is above the allowed limit.",
      });
    }

    if (!ALLOWED_METHODS.includes(cleanPaymentMethod)) {
      return res.status(400).json({
        success: false,
        message: "Choose Visa/Mastercard or PayPal.",
      });
    }

    // One-time donations only.
    if (cleanFrequency !== "one-time") {
      return res.status(400).json({
        success: false,
        message:
          "Monthly donations are not yet available. Please choose a one-time donation.",
      });
    }

    if (cleanCurrency !== "USD") {
      return res.status(400).json({
        success: false,
        message: "Card and PayPal donations must be in USD.",
      });
    }

    // ----------------------------------------------
    // CREATE DONATION REFERENCE
    // ----------------------------------------------

    const reference = createReference();

    const billingAddress = {
      addressLine1: String(addressLine1 || "").trim(),
      addressLine2: String(addressLine2 || "").trim(),
      city: String(city || "").trim(),
      state: String(state || "").trim(),
      postalCode: String(postalCode || "").trim(),
    };

    // ----------------------------------------------
    // SAVE DONATION IN SUPABASE FIRST
    // ----------------------------------------------

    const { data: donation, error: insertError } = await supabase
      .from("donations")
      .insert({
        reference,
        full_name: cleanName,
        donor_name: cleanName,
        email: cleanEmail,
        phone: cleanPhone || null,
        billing_address: billingAddress,
        amount: donationAmount,
        currency: cleanCurrency,
        cause: cleanCause,
        frequency: cleanFrequency,
        payment_method: cleanPaymentMethod,
        status: "pending",
        payment_status: "pending",
        message: cleanMessage || null,
      })
      .select()
      .single();

    if (insertError) {
      console.error("Donation database error:", insertError);
      throw new Error("Unable to save your donation.");
    }

    donationId = donation.id;

    let response = {};

    // ==================================================
    // PAYPAL CHECKOUT
    // ==================================================

    if (cleanPaymentMethod === "paypal") {
      const checkout = await createPaypalOrder({
        id: donation.id,
        reference,
        donorName: cleanName,
        email: cleanEmail,
        amount: donationAmount,
        currency: cleanCurrency,
        cause: cleanCause,
      });

      if (!checkout?.checkoutUrl || !checkout?.orderId) {
        throw new Error(
          "PayPal did not return a valid checkout URL and order ID."
        );
      }

      await saveProviderReference(
        donation.id,
        checkout.orderId
      );

      response = {
        checkoutUrl: checkout.checkoutUrl,
        provider: "paypal",
      };
    }

    // ==================================================
    // NYLON PAY VISA / MASTERCARD CHECKOUT
    // ==================================================

    if (cleanPaymentMethod === "card") {
      const checkout = await createNylonPayCheckout({
        id: donation.id,
        reference,
        donorName: cleanName,
        email: cleanEmail,
        amount: donationAmount,
        currency: cleanCurrency,
        cause: cleanCause,
      });

      if (!checkout?.checkoutUrl) {
        throw new Error(
          "Nylon Pay did not return a valid checkout URL."
        );
      }

      if (!checkout.providerReference) {
        throw new Error(
          "Nylon Pay did not return a transaction reference. Please contact the payment provider."
        );
      }

      await saveProviderReference(
        donation.id,
        checkout.providerReference
      );

      response = {
        checkoutUrl: checkout.checkoutUrl,
        provider: "nylonpay",
      };
    }

    // ----------------------------------------------
    // SUCCESS RESPONSE
    // ----------------------------------------------

    return res.status(200).json({
      success: true,
      donationId: donation.id,
      reference,
      ...response,
    });
  } catch (error) {
    console.error("Create checkout error:", error);

    if (donationId) {
      try {
        await markDonationFailed(
          donationId,
          "Checkout initialization failed. No payment has been confirmed."
        );
      } catch (updateError) {
        console.error("Could not update donation:", updateError);
      }
    }

    return res.status(500).json({
      success: false,
      message:
        process.env.NODE_ENV === "production"
          ? "Unable to start your donation payment. Please try again."
          : error.message,
    });
  }
}

// ==================================================
// 2. VERIFY NYLON PAY TRANSACTION
// ==================================================

async function processNylonPayNotification(reference) {
  if (!reference) {
    throw new Error(
      "Nylon Pay transaction reference is missing."
    );
  }

  const donation = await findDonationForNylon(reference);

  if (!donation) {
    throw new Error("Donation record was not found.");
  }

  if (donation.payment_method !== "card") {
    throw new Error(
      "This donation is not a Nylon Pay card payment."
    );
  }

  if (donation.payment_status === "paid") {
    return {
      status: "success",
      reference: donation.reference,
    };
  }

  const providerReference =
    donation.provider_reference || reference;

  const transaction = await verifyNylonPayTransaction(
    providerReference
  );

  const txReference = String(
    transaction.reference || transaction.id || ""
  ).trim();

  const txStatus = normalizeStatus(
    transaction.status || transaction.paymentStatus
  );

  const txAmount = Number(transaction.amount);

  const txCurrency = String(
    transaction.currency || ""
  )
    .trim()
    .toUpperCase();

  const validReferences = [
    donation.reference,
    donation.provider_reference,
  ].filter(Boolean);

  const matches =
    validReferences.includes(txReference) &&
    Number.isFinite(txAmount) &&
    txAmount === Number(donation.amount) &&
    txCurrency === String(donation.currency).toUpperCase();

  if (!matches) {
    throw new Error(
      "Nylon Pay transaction details do not match this donation."
    );
  }

  if (txStatus === "success") {
    await markDonationPaid(
      donation.id,
      `Nylon Pay payment verified: ${donation.reference}`
    );

    return {
      status: "success",
      reference: donation.reference,
    };
  }

  if (txStatus === "failed") {
    await markDonationFailed(
      donation.id,
      "Nylon Pay reported that the payment failed."
    );

    return {
      status: "failed",
      reference: donation.reference,
    };
  }

  if (txStatus === "pending") {
    return {
      status: "pending",
      reference: donation.reference,
    };
  }

  throw new Error(
    "Nylon Pay returned an unrecognised transaction status."
  );
}

// ==================================================
// 3. NYLON PAY CALLBACK
// GET /api/payments/nylonpay/callback
// ==================================================

export async function nylonpayCallback(req, res) {
  try {
    const reference =
      req.query.reference ||
      req.query.transaction_reference;

    const result = await processNylonPayNotification(
      reference
    );

    return res.redirect(
      redirectToDonation(
        result.status,
        result.reference
      )
    );
  } catch (error) {
    console.error("Nylon Pay callback error:", error);

    return res.redirect(
      redirectToDonation(
        "pending",
        req.query.reference ||
          req.query.transaction_reference ||
          ""
      )
    );
  }
}

// ==================================================
// 4. NYLON PAY WEBHOOK
// POST /api/payments/nylonpay/webhook
// ==================================================

export async function nylonpayWebhook(req, res) {
  try {
    const signature = req.get("X-Nylon-Signature");
    const rawPayload = req.rawBody;

    if (!rawPayload || !signature) {
      return res.status(401).json({
        success: false,
        message:
          "Missing Nylon Pay webhook signature or raw body.",
      });
    }

    const valid = verifyNylonPayWebhookSignature({
      payload: rawPayload,
      signature,
    });

    if (!valid) {
      return res.status(401).json({
        success: false,
        message: "Invalid Nylon Pay webhook signature.",
      });
    }

    const reference =
      req.body?.reference ||
      req.body?.transaction_reference ||
      req.body?.data?.reference ||
      req.body?.data?.transaction_reference;

    if (!reference) {
      return res.status(400).json({
        success: false,
        message:
          "Nylon Pay webhook is missing its transaction reference.",
      });
    }

    const result = await processNylonPayNotification(
      reference
    );

    return res.status(200).json({
      success: true,
      paymentStatus: result.status,
      reference: result.reference,
    });
  } catch (error) {
    console.error("Nylon Pay webhook error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process Nylon Pay notification.",
    });
  }
}

// ==================================================
// 5. PAYPAL PAYMENT RETURN
// GET /api/payments/paypal/return
// ==================================================

export async function paypalReturn(req, res) {
  try {
    const orderId = req.query.token;

    if (!orderId) {
      return res.redirect(
        redirectToDonation("pending")
      );
    }

    const donation =
      await findDonationByProviderReference(orderId);

    if (!donation) {
      return res.redirect(
        redirectToDonation("pending")
      );
    }

    if (donation.payment_status === "paid") {
      return res.redirect(
        redirectToDonation(
          "success",
          donation.reference
        )
      );
    }

    const capture = await capturePaypalOrder(orderId);

    const matches =
      capture.status === "COMPLETED" &&
      capture.donationId === donation.id &&
      capture.reference === donation.reference &&
      Number(capture.amount) === Number(donation.amount) &&
      String(capture.currency).toUpperCase() ===
        String(donation.currency).toUpperCase();

    if (!matches) {
      return res.redirect(
        redirectToDonation(
          "pending",
          donation.reference
        )
      );
    }

    await markDonationPaid(
      donation.id,
      `PayPal capture: ${capture.captureId}`
    );

    return res.redirect(
      redirectToDonation(
        "success",
        donation.reference
      )
    );
  } catch (error) {
    console.error("PayPal return error:", error);

    return res.redirect(
      redirectToDonation("pending")
    );
  }
}

// ==================================================
// 6. PAYPAL WEBHOOK
// POST /api/payments/paypal/webhook
// ==================================================

export async function paypalWebhook(req, res) {
  try {
    const event = req.body;

    const verified = await verifyPaypalWebhook(
      req.headers,
      event
    );

    if (!verified) {
      return res.status(401).json({
        success: false,
        message: "Invalid PayPal webhook signature.",
      });
    }

    if (
      event.event_type !== "PAYMENT.CAPTURE.COMPLETED"
    ) {
      return res.status(200).json({
        success: true,
        message: "Webhook received.",
      });
    }

    const capture = event.resource;

    const donationId = capture.custom_id;
    const amount = capture.amount?.value;
    const currency = capture.amount?.currency_code;

    if (
      !donationId ||
      amount == null ||
      !currency
    ) {
      return res.status(200).json({
        success: true,
        message: "Webhook received without donation details.",
      });
    }

    const donation = await findDonationById(donationId);

    if (!donation) {
      return res.status(200).json({
        success: true,
        message: "Donation record was not found.",
      });
    }

    const matches =
      Number(amount) === Number(donation.amount) &&
      currency.toUpperCase() ===
        donation.currency.toUpperCase() &&
      donation.payment_method === "paypal";

    if (!matches) {
      console.error(
        "PayPal webhook amount or currency mismatch:",
        donation.reference
      );

      return res.status(200).json({
        success: true,
        message: "Payment details did not match the donation.",
      });
    }

    if (donation.payment_status !== "paid") {
      await markDonationPaid(
        donation.id,
        `PayPal webhook capture: ${capture.id || "verified"}`
      );
    }

    return res.status(200).json({
      success: true,
      message: "Donation payment confirmed.",
    });
  } catch (error) {
    console.error("PayPal webhook error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process PayPal webhook.",
    });
  }
}

// ==================================================
// 7. DONATION PAYMENT STATUS
// GET /api/payments/status/:reference
// ==================================================

export async function getDonationPaymentStatus(req, res) {
  try {
    const reference = String(
      req.params.reference || ""
    ).trim();

    if (!reference) {
      return res.status(400).json({
        success: false,
        message: "A donation reference is required.",
      });
    }

    const donation = await findDonationByReference(reference);

    if (!donation) {
      return res.status(404).json({
        success: false,
        message: "Donation record was not found.",
      });
    }

    if (
      donation.payment_method === "card" &&
      donation.payment_status === "pending" &&
      donation.provider_reference
    ) {
      try {
        const result = await processNylonPayNotification(
          donation.provider_reference
        );

        return res.status(200).json({
          success: true,
          reference,
          paymentStatus: result.status,
        });
      } catch (verificationError) {
        console.error(
          "Nylon Pay status verification error:",
          verificationError.message
        );
      }
    }

    return res.status(200).json({
      success: true,
      reference,
      paymentStatus:
        donation.payment_status === "paid"
          ? "success"
          : donation.payment_status,
    });
  } catch (error) {
    console.error("Donation status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve donation status.",
    });
  }
}
