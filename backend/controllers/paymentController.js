
import { randomUUID } from "node:crypto";
import { supabase } from "../config/supabase.js";

import {
  createObPayCheckout,
  verifyObPayTransaction,
  verifyObPayWebhookSignature,
} from "../services/obpayService.js";

import {
  createPaypalOrder,
  capturePaypalOrder,
  verifyPaypalWebhook,
  createPaypalSubscription,
  getPaypalSubscription,
} from "../services/paypalService.js";

import { sendDonationMessageEmail } from "../services/emailService.js";

// ==================================================
// CONFIGURATION
// ==================================================

const FRONTEND_URL = (
  process.env.FRONTEND_URL || "http://localhost:5173"
).replace(/\/+$/, "");

const DONATION_CURRENCY = "USD";
const MAX_DONATION_AMOUNT = 1000000;

// ==================================================
// GENERAL HELPERS
// ==================================================

function createReference() {
  return `TWI-${Date.now()}-${randomUUID()
    .replace(/-/g, "")
    .substring(0, 12)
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

function normalizeCurrency(currency) {
  return String(currency || "").trim().toUpperCase();
}

function normalizeStatus(status) {
  const value = String(status || "").trim().toLowerCase();

  if (
    ["success", "successful", "completed", "paid"].includes(value)
  ) {
    return "success";
  }

  if (
    ["failed", "failure", "declined", "cancelled", "canceled", "rejected"].includes(value)
  ) {
    return "failed";
  }

  if (
    ["pending", "processing", "initiated", "created", "on_hold", "on-hold"].includes(value)
  ) {
    return "pending";
  }

  return "unknown";
}

function isValidAmount(amount) {
  return (
    Number.isFinite(amount) &&
    amount >= 0.5 &&
    amount <= MAX_DONATION_AMOUNT &&
    Math.round(amount * 100) === amount * 100
  );
}

function amountsMatch(first, second) {
  const a = Number(first);
  const b = Number(second);

  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.round(a * 100) === Math.round(b * 100)
  );
}

// ==================================================
// OBPAY TRANSACTION VALIDATION
// ==================================================

function getTransactionAmount(transaction) {
  const amount = Number(transaction?.amount);

  return Number.isFinite(amount) ? amount : null;
}

function getTransactionReference(transaction) {
  return String(transaction?.reference || "").trim();
}

function validateObPayTransaction(transaction, donation) {
  const transactionReference = getTransactionReference(transaction);
  const amount = getTransactionAmount(transaction);
  const currency = normalizeCurrency(transaction?.currency);
  const type = String(transaction?.type || "").toLowerCase();
  const status = normalizeStatus(transaction?.status);

  const matches =
    transactionReference === donation.reference &&
    amount !== null &&
    amountsMatch(amount, donation.amount) &&
    currency === normalizeCurrency(donation.currency) &&
    type === "collection";

  if (!matches) {
    console.error("ObPay transaction mismatch:", {
      donationReference: donation.reference,
      transactionReference,
      expectedAmount: donation.amount,
      returnedAmount: amount,
      expectedCurrency: donation.currency,
      returnedCurrency: currency,
      transactionType: type,
    });

    throw new Error(
      "ObPay transaction details do not match this donation."
    );
  }

  return status;
}

// ==================================================
// PAYPAL CAPTURE VALIDATION
// ==================================================

function validatePaypalCapture(capture, donation) {
  const status = String(capture?.status || "").toUpperCase();

  const amount = capture?.amount;
  const currency = normalizeCurrency(capture?.currency);

  const matches =
    String(capture?.donationId || "") === String(donation.id) &&
    String(capture?.reference || "") === String(donation.reference) &&
    amountsMatch(amount, donation.amount) &&
    currency === normalizeCurrency(donation.currency);

  if (!matches) {
    console.error("PayPal capture mismatch:", {
      donationId: donation.id,
      returnedDonationId: capture?.donationId,
      donationReference: donation.reference,
      returnedReference: capture?.reference,
      expectedAmount: donation.amount,
      returnedAmount: amount,
      expectedCurrency: donation.currency,
      returnedCurrency: currency,
    });

    throw new Error(
      "PayPal payment details do not match this donation."
    );
  }

  return status;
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

async function findDonationByProviderReference(providerReference) {
  const { data, error } = await supabase
    .from("donations")
    .select("*")
    .eq("provider_reference", providerReference)
    .maybeSingle();

  if (error) throw error;

  return data;
}

async function markDonationPaid(id, paymentNote) {
  const { data, error } = await supabase
    .from("donations")
    .update({
      payment_status: "paid",
      status: "completed",
      payment_note: paymentNote,
      paid_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("payment_status", "pending")
    .select();

  if (error) throw error;

  // Only the call that actually turned the donation from pending to paid
  // gets a row back, so the team is emailed once per donation
  const donation = Array.isArray(data) ? data[0] : data;

  if (donation) {
    try {
      await sendDonationMessageEmail(donation);
    } catch (emailError) {
      console.error(
        `Donation ${donation.reference || id} is paid, but the message email failed:`,
        emailError.message
      );
    }
  }
}

async function markDonationFailed(id, paymentNote) {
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
// PROCESS OBPAY TRANSACTION
// ==================================================

async function processObPayTransaction(reference) {
  const cleanReference = String(reference || "").trim();

  if (!cleanReference) {
    throw new Error("Donation reference is required.");
  }

  const donation = await findDonationByReference(cleanReference);

  if (!donation) {
    throw new Error("Donation record was not found.");
  }

  if (donation.payment_method !== "card") {
    throw new Error("This is not an ObPay card donation.");
  }

  if (donation.payment_status === "paid") {
    return {
      status: "success",
      reference: donation.reference,
    };
  }

  if (donation.payment_status === "failed") {
    return {
      status: "failed",
      reference: donation.reference,
    };
  }

  const transaction = await verifyObPayTransaction(
    donation.reference
  );

  const transactionStatus = validateObPayTransaction(
    transaction,
    donation
  );

  if (transactionStatus === "success") {
    await markDonationPaid(
      donation.id,
      "ObPay collection verified successfully."
    );

    return {
      status: "success",
      reference: donation.reference,
    };
  }

  if (transactionStatus === "failed") {
    await markDonationFailed(
      donation.id,
      "ObPay confirmed that this collection failed."
    );

    return {
      status: "failed",
      reference: donation.reference,
    };
  }

  return {
    status: "pending",
    reference: donation.reference,
  };
}

// ==================================================
// PROCESS PAYPAL CAPTURE
// ==================================================

async function processPaypalCapture(orderId) {
  const cleanOrderId = String(orderId || "").trim();

  if (!cleanOrderId) {
    throw new Error("PayPal order ID is required.");
  }

  const donation = await findDonationByProviderReference(
    cleanOrderId
  );

  if (!donation) {
    throw new Error("PayPal donation record was not found.");
  }

  if (donation.payment_method !== "paypal") {
    throw new Error("This is not a PayPal donation.");
  }

  if (donation.payment_status === "paid") {
    return {
      status: "success",
      reference: donation.reference,
    };
  }

  if (donation.payment_status === "failed") {
    return {
      status: "failed",
      reference: donation.reference,
    };
  }

  // Capture through PayPal's server API.
  const capture = await capturePaypalOrder(cleanOrderId);

  const captureStatus = validatePaypalCapture(
    capture,
    donation
  );

  if (captureStatus === "COMPLETED") {
    await markDonationPaid(
      donation.id,
      `PayPal payment captured successfully. Capture ID: ${capture.captureId}`
    );

    return {
      status: "success",
      reference: donation.reference,
    };
  }

  if (captureStatus === "DENIED") {
    await markDonationFailed(
      donation.id,
      "PayPal declined the payment capture."
    );

    return {
      status: "failed",
      reference: donation.reference,
    };
  }

  return {
    status: "pending",
    reference: donation.reference,
  };
}

// ==================================================
// MONTHLY PAYPAL DONATIONS (SUBSCRIPTIONS)
// ==================================================
//
// The first month is recorded on the donation made at checkout. Each later
// month PayPal sends PAYMENT.SALE.COMPLETED, and that payment is saved as a
// new paid donation row (same donor, frequency "monthly"), keyed by the
// PayPal sale ID so a repeated webhook never records it twice.

const FIRST_PAYMENT_MARK = "First monthly payment received";
const SALE_ID_MARK = "Sale ID:";

async function findMonthlyDonation(subscriptionId) {
  const donation = await findDonationByProviderReference(subscriptionId);

  if (
    !donation ||
    donation.payment_method !== "paypal" ||
    donation.frequency !== "monthly"
  ) {
    return null;
  }

  return donation;
}

// Checks a subscription with PayPal and records its first payment.
async function processPaypalSubscription(subscriptionId) {
  const cleanId = String(subscriptionId || "").trim();

  if (!cleanId) {
    throw new Error("PayPal subscription ID is required.");
  }

  const donation = await findMonthlyDonation(cleanId);

  if (!donation) {
    throw new Error("Monthly PayPal donation record was not found.");
  }

  if (donation.payment_status === "paid") {
    return { status: "success", reference: donation.reference };
  }

  if (donation.payment_status === "failed") {
    return { status: "failed", reference: donation.reference };
  }

  const subscription = await getPaypalSubscription(cleanId);

  if (String(subscription.donationId || "") !== String(donation.id)) {
    console.error("PayPal subscription mismatch:", {
      donationId: donation.id,
      returnedDonationId: subscription.donationId,
      subscriptionId: cleanId,
    });

    throw new Error("PayPal subscription does not match this donation.");
  }

  if (["CANCELLED", "EXPIRED"].includes(subscription.status)) {
    await markDonationFailed(
      donation.id,
      `PayPal monthly subscription ${subscription.status.toLowerCase()} before the first payment.`
    );

    return { status: "failed", reference: donation.reference };
  }

  const firstPayment = subscription.lastPayment;

  if (
    subscription.status === "ACTIVE" &&
    firstPayment &&
    amountsMatch(firstPayment.amount, donation.amount) &&
    normalizeCurrency(firstPayment.currency) ===
      normalizeCurrency(donation.currency)
  ) {
    await markDonationPaid(
      donation.id,
      `PayPal monthly subscription active. ${FIRST_PAYMENT_MARK} ${firstPayment.time || ""}.`.trim()
    );

    return { status: "success", reference: donation.reference };
  }

  // Approved or active, first payment not reported yet: the
  // PAYMENT.SALE.COMPLETED webhook will record it.
  return { status: "pending", reference: donation.reference };
}

// One completed monthly payment from a PAYMENT.SALE.COMPLETED webhook.
async function recordMonthlyPayment(sale) {
  const subscriptionId = String(sale.billing_agreement_id || "").trim();
  const saleId = String(sale.id || "").trim();

  if (!subscriptionId || !saleId) {
    return { handled: false, message: "Sale is not part of a subscription." };
  }

  const donation = await findMonthlyDonation(subscriptionId);

  if (!donation) {
    return { handled: false, message: "Monthly PayPal donation record was not found." };
  }

  const state = String(sale.state || "").toLowerCase();
  const amount = sale.amount?.total;
  const currency = normalizeCurrency(sale.amount?.currency);

  if (
    state !== "completed" ||
    !amountsMatch(amount, donation.amount) ||
    currency !== normalizeCurrency(donation.currency)
  ) {
    console.error("PayPal monthly payment mismatch:", {
      subscriptionId,
      saleId,
      state,
      expectedAmount: donation.amount,
      returnedAmount: amount,
      expectedCurrency: donation.currency,
      returnedCurrency: currency,
    });

    throw new Error("PayPal monthly payment does not match the donation.");
  }

  // Already recorded (PayPal can send the same webhook more than once)
  if (String(donation.payment_note || "").includes(`${SALE_ID_MARK} ${saleId}`)) {
    return { handled: true, reference: donation.reference };
  }

  const existing = await findDonationByProviderReference(saleId);

  if (existing) {
    return { handled: true, reference: existing.reference };
  }

  // First month, not yet recorded: mark the original donation paid
  if (donation.payment_status === "pending") {
    await markDonationPaid(
      donation.id,
      `PayPal monthly subscription active. ${FIRST_PAYMENT_MARK}. ${SALE_ID_MARK} ${saleId}`
    );

    return { handled: true, reference: donation.reference };
  }

  // First month already recorded from the return page (which has no sale
  // ID): this webhook is that same payment if it is from the same day
  const note = String(donation.payment_note || "");
  const paidAt = Date.parse(donation.paid_at || "");
  const saleTime = Date.parse(sale.create_time || sale.update_time || "");
  const sameFirstPayment =
    note.includes(FIRST_PAYMENT_MARK) &&
    !note.includes(SALE_ID_MARK) &&
    Number.isFinite(paidAt) &&
    Number.isFinite(saleTime) &&
    Math.abs(saleTime - paidAt) < 24 * 60 * 60 * 1000;

  if (sameFirstPayment) {
    const { error } = await supabase
      .from("donations")
      .update({ payment_note: `${note} ${SALE_ID_MARK} ${saleId}` })
      .eq("id", donation.id);

    if (error) throw error;

    return { handled: true, reference: donation.reference };
  }

  // A later month: save it as its own paid donation
  const reference = createReference();

  const { error } = await supabase.from("donations").insert({
    reference,
    full_name: donation.full_name,
    donor_name: donation.donor_name,
    email: donation.email,
    phone: donation.phone,
    billing_address: donation.billing_address,
    amount: donation.amount,
    currency: donation.currency,
    cause: donation.cause,
    frequency: "monthly",
    payment_method: "paypal",
    status: "completed",
    payment_status: "paid",
    provider_reference: saleId,
    payment_note:
      `Monthly PayPal payment for subscription ${subscriptionId} ` +
      `(first gift ${donation.reference}). ${SALE_ID_MARK} ${saleId}`,
    paid_at: new Date().toISOString(),
  });

  if (error) throw error;

  console.log("PAYPAL MONTHLY PAYMENT RECORDED:", {
    subscriptionId,
    saleId,
    reference,
  });

  return { handled: true, reference };
}

// ==================================================
// 1. CREATE DONATION CHECKOUT
// POST /api/payments/checkout
// ==================================================

export async function createCheckout(req, res) {
  let donationId = null;
  let reference = null;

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
      currency = DONATION_CURRENCY,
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

    const cleanCurrency = normalizeCurrency(currency);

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
      !Number.isFinite(donationAmount)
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

    if (!isValidAmount(donationAmount)) {
      return res.status(400).json({
        success: false,
        message:
          "Enter a valid USD donation amount with up to two decimal places. The minimum is $0.50.",
      });
    }

    if (!["card", "paypal"].includes(cleanPaymentMethod)) {
      return res.status(400).json({
        success: false,
        message: "Choose Visa/Mastercard or PayPal.",
      });
    }

    if (!["one-time", "monthly"].includes(cleanFrequency)) {
      return res.status(400).json({
        success: false,
        message: "Choose a one-time or monthly donation.",
      });
    }

    // ObPay has no recurring payments: monthly gifts go through PayPal
    if (cleanFrequency === "monthly" && cleanPaymentMethod !== "paypal") {
      return res.status(400).json({
        success: false,
        message:
          "Monthly donations are available with PayPal or bank transfer. Visa / Mastercard donations are one-time.",
      });
    }

    if (cleanCurrency !== DONATION_CURRENCY) {
      return res.status(400).json({
        success: false,
        message: "Donations must use USD.",
      });
    }

    // ----------------------------------------------
    // CREATE DONATION REFERENCE
    // ----------------------------------------------

    reference = createReference();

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
        amount: Number(donationAmount.toFixed(2)),
        currency: DONATION_CURRENCY,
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

    // ----------------------------------------------
    // OBPAY CHECKOUT
    // ----------------------------------------------

    if (cleanPaymentMethod === "card") {
      const checkout = await createObPayCheckout({
        id: donation.id,
        reference,
        donorName: cleanName,
        email: cleanEmail,
        amount: Number(donationAmount.toFixed(2)),
        currency: DONATION_CURRENCY,
        cause: cleanCause,
      });

      if (!checkout?.checkoutUrl || !checkout?.providerReference) {
        throw new Error(
          "ObPay did not return a valid checkout URL and reference."
        );
      }

      const { error: updateError } = await supabase
        .from("donations")
        .update({
          provider_reference: checkout.providerReference,
          payment_note: "ObPay hosted card checkout created.",
        })
        .eq("id", donation.id);

      if (updateError) {
        console.error("Could not save ObPay reference:", updateError);
        throw new Error("Unable to save the payment reference.");
      }

      return res.status(200).json({
        success: true,
        donationId: donation.id,
        reference,
        checkoutUrl: checkout.checkoutUrl,
        provider: "obpay",
        paymentStatus: "pending",
      });
    }

    // ----------------------------------------------
    // PAYPAL CHECKOUT
    // ----------------------------------------------

    if (cleanPaymentMethod === "paypal" && cleanFrequency === "monthly") {
      const subscription = await createPaypalSubscription({
        id: donation.id,
        reference,
        donorName: cleanName,
        email: cleanEmail,
        amount: Number(donationAmount.toFixed(2)),
        currency: DONATION_CURRENCY,
        cause: cleanCause,
      });

      const { error: updateError } = await supabase
        .from("donations")
        .update({
          provider_reference: subscription.subscriptionId,
          payment_note: "PayPal monthly subscription created.",
        })
        .eq("id", donation.id);

      if (updateError) {
        console.error("Could not save PayPal subscription:", updateError);
        throw new Error("Unable to save the PayPal subscription reference.");
      }

      return res.status(200).json({
        success: true,
        donationId: donation.id,
        reference,
        subscriptionId: subscription.subscriptionId,
        checkoutUrl: subscription.checkoutUrl,
        provider: "paypal",
        frequency: "monthly",
        paymentStatus: "pending",
      });
    }

    if (cleanPaymentMethod === "paypal") {
      const paypalOrder = await createPaypalOrder({
        id: donation.id,
        reference,
        donorName: cleanName,
        email: cleanEmail,
        amount: Number(donationAmount.toFixed(2)),
        currency: DONATION_CURRENCY,
        cause: cleanCause,
      });

      if (!paypalOrder?.orderId || !paypalOrder?.checkoutUrl) {
        throw new Error(
          "PayPal did not return a valid checkout URL and order ID."
        );
      }

      const { error: updateError } = await supabase
        .from("donations")
        .update({
          provider_reference: paypalOrder.orderId,
          payment_note: "PayPal checkout order created.",
        })
        .eq("id", donation.id);

      if (updateError) {
        console.error("Could not save PayPal order:", updateError);
        throw new Error("Unable to save the PayPal order reference.");
      }

      return res.status(200).json({
        success: true,
        donationId: donation.id,
        reference,
        orderId: paypalOrder.orderId,
        checkoutUrl: paypalOrder.checkoutUrl,
        provider: "paypal",
        paymentStatus: "pending",
      });
    }

  } catch (error) {
    console.error("Donation checkout error:", error);

    // Keep pending if checkout initialization is uncertain.
    return res.status(502).json({
      success: false,
      message:
        process.env.NODE_ENV === "production"
          ? "We could not confirm checkout initialization. Please contact us before trying again."
          : error.message,
      donationId,
      reference,
    });
  }
}

// ==================================================
// 2. OBPAY WEBHOOK
// POST /api/payments/obpay/webhook
// ==================================================

export async function obpayWebhook(req, res) {
  try {
    const signature = req.get("X-ObPay-Signature");
    const rawBody = req.rawBody;

    if (!rawBody || !signature) {
      return res.status(401).json({
        success: false,
        message: "Missing ObPay signature or raw request body.",
      });
    }

    const validSignature = verifyObPayWebhookSignature({
      payload: rawBody,
      signature,
    });

    if (!validSignature) {
      return res.status(401).json({
        success: false,
        message: "Invalid ObPay webhook signature.",
      });
    }

    const event = req.body;

    if (!event || typeof event !== "object") {
      return res.status(400).json({
        success: false,
        message: "Invalid ObPay webhook payload.",
      });
    }

    const eventType = String(event.event || "").toLowerCase();

    if (eventType === "test.ping") {
      return res.status(200).json({
        success: true,
        message: "ObPay webhook test received.",
      });
    }

    if (
      eventType !== "collection.success" &&
      eventType !== "collection.failed"
    ) {
      return res.status(200).json({
        success: true,
        message: "Event received; no donation action required.",
      });
    }

    const reference = String(event.data?.reference || "").trim();

    if (!reference) {
      return res.status(400).json({
        success: false,
        message: "ObPay event is missing its donation reference.",
      });
    }

    // Always verify against the ObPay API before updating Supabase.
    const result = await processObPayTransaction(reference);

    return res.status(200).json({
      success: true,
      reference: result.reference,
      paymentStatus: result.status,
    });

  } catch (error) {
    console.error("ObPay webhook processing error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process ObPay payment notification.",
    });
  }
}

// ==================================================
// 3. PAYPAL RETURN
// GET /api/payments/paypal/return
// ==================================================

export async function paypalReturn(req, res) {
  const orderId = String(req.query.token || "").trim();

  if (!orderId) {
    return res.redirect(redirectToDonation("cancelled"));
  }

  try {
    const donation = await findDonationByProviderReference(orderId);

    if (!donation || donation.payment_method !== "paypal") {
      return res.redirect(redirectToDonation("failed"));
    }

    if (donation.payment_status === "paid") {
      return res.redirect(
        redirectToDonation("success", donation.reference)
      );
    }

    if (donation.payment_status === "failed") {
      return res.redirect(
        redirectToDonation("failed", donation.reference)
      );
    }

    // The redirect is not proof of payment.
    // Capture and validate the order on the server.
    const result = await processPaypalCapture(orderId);

    return res.redirect(
      redirectToDonation(result.status, result.reference)
    );

  } catch (error) {
    console.error("PayPal return processing error:", error);

    // A capture error is not necessarily proof of payment failure.
    // Leave the donation pending for webhook reconciliation.
    try {
      const donation = await findDonationByProviderReference(orderId);

      return res.redirect(
        redirectToDonation(
          "pending",
          donation?.reference || ""
        )
      );
    } catch {
      return res.redirect(redirectToDonation("pending"));
    }
  }
}

// ==================================================
// 3b. PAYPAL MONTHLY SUBSCRIPTION RETURN
// GET /api/payments/paypal/subscription/return
// ==================================================

export async function paypalSubscriptionReturn(req, res) {
  const subscriptionId = String(req.query.subscription_id || "").trim();

  if (!subscriptionId) {
    return res.redirect(redirectToDonation("cancelled"));
  }

  try {
    // The redirect is not proof of payment: check with PayPal
    const result = await processPaypalSubscription(subscriptionId);

    return res.redirect(redirectToDonation(result.status, result.reference));
  } catch (error) {
    console.error("PayPal subscription return error:", error);

    try {
      const donation = await findMonthlyDonation(subscriptionId);

      return res.redirect(
        redirectToDonation("pending", donation?.reference || "")
      );
    } catch {
      return res.redirect(redirectToDonation("pending"));
    }
  }
}

// ==================================================
// 4. PAYPAL WEBHOOK
// POST /api/payments/paypal/webhook
// ==================================================

export async function paypalWebhook(req, res) {
  try {
    const event = req.body;

    if (!event || typeof event !== "object") {
      return res.status(400).json({
        success: false,
        message: "Invalid PayPal webhook payload.",
      });
    }

    // Verify the webhook with PayPal before processing it.
    const validSignature = await verifyPaypalWebhook(
      req.headers,
      event
    );

    if (!validSignature) {
      return res.status(401).json({
        success: false,
        message: "Invalid PayPal webhook signature.",
      });
    }

    const eventType = String(event.event_type || "").toUpperCase();

    // ----------------------------------------------
    // MONTHLY: SUBSCRIPTION ACTIVATED
    // ----------------------------------------------

    if (eventType === "BILLING.SUBSCRIPTION.ACTIVATED") {
      const subscriptionId = String(event.resource?.id || "").trim();
      const donation = subscriptionId
        ? await findMonthlyDonation(subscriptionId)
        : null;

      if (!donation) {
        return res.status(200).json({
          success: true,
          message: "Subscription event received; no matching donation.",
        });
      }

      const result = await processPaypalSubscription(subscriptionId);

      return res.status(200).json({
        success: true,
        reference: result.reference,
        paymentStatus: result.status,
      });
    }

    // ----------------------------------------------
    // MONTHLY: A MONTH'S PAYMENT COMPLETED
    // ----------------------------------------------

    if (eventType === "PAYMENT.SALE.COMPLETED") {
      const result = await recordMonthlyPayment(event.resource || {});

      return res.status(200).json({
        success: true,
        ...(result.reference ? { reference: result.reference } : {}),
        message: result.handled
          ? "Monthly payment recorded."
          : result.message,
      });
    }

    // ----------------------------------------------
    // MONTHLY: SUBSCRIPTION ENDED
    // ----------------------------------------------

    if (
      [
        "BILLING.SUBSCRIPTION.CANCELLED",
        "BILLING.SUBSCRIPTION.EXPIRED",
        "BILLING.SUBSCRIPTION.SUSPENDED",
      ].includes(eventType)
    ) {
      const subscriptionId = String(event.resource?.id || "").trim();
      const donation = subscriptionId
        ? await findMonthlyDonation(subscriptionId)
        : null;

      // Ended before its first payment: that donation never happened
      if (donation && donation.payment_status === "pending") {
        await markDonationFailed(
          donation.id,
          `PayPal monthly subscription ended before the first payment (${eventType}).`
        );
      }

      if (donation) {
        console.log("PAYPAL MONTHLY SUBSCRIPTION ENDED:", {
          subscriptionId,
          eventType,
          reference: donation.reference,
        });
      }

      return res.status(200).json({
        success: true,
        message: "Subscription status received.",
      });
    }

    // ----------------------------------------------
    // PAYPAL ORDER APPROVED
    // ----------------------------------------------

    if (eventType === "CHECKOUT.ORDER.APPROVED") {
      const orderId = String(event.resource?.id || "").trim();

      if (!orderId) {
        return res.status(400).json({
          success: false,
          message: "PayPal order ID is missing.",
        });
      }

      const result = await processPaypalCapture(orderId);

      return res.status(200).json({
        success: true,
        reference: result.reference,
        paymentStatus: result.status,
      });
    }

    // ----------------------------------------------
    // PAYPAL CAPTURE COMPLETED
    // ----------------------------------------------

    if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
      const capture = event.resource || {};

      const orderId = String(
        capture.supplementary_data?.related_ids?.order_id || ""
      ).trim();

      if (!orderId) {
        return res.status(400).json({
          success: false,
          message: "PayPal capture is missing its order ID.",
        });
      }

      const donation = await findDonationByProviderReference(
        orderId
      );

      if (!donation || donation.payment_method !== "paypal") {
        return res.status(404).json({
          success: false,
          message: "PayPal donation record was not found.",
        });
      }

      if (donation.payment_status === "paid") {
        return res.status(200).json({
          success: true,
          reference: donation.reference,
          paymentStatus: "success",
        });
      }

      const captureStatus = String(
        capture.status || ""
      ).toUpperCase();

      const amount = capture.amount?.value;
      const currency = normalizeCurrency(
        capture.amount?.currency_code
      );

      const matches =
        captureStatus === "COMPLETED" &&
        amountsMatch(amount, donation.amount) &&
        currency === normalizeCurrency(donation.currency);

      if (!matches) {
        console.error("PayPal webhook capture mismatch:", {
          orderId,
          expectedAmount: donation.amount,
          returnedAmount: amount,
          expectedCurrency: donation.currency,
          returnedCurrency: currency,
          captureStatus,
        });

        return res.status(400).json({
          success: false,
          message: "PayPal capture details do not match the donation.",
        });
      }

      await markDonationPaid(
        donation.id,
        `PayPal webhook confirmed completed capture. Capture ID: ${capture.id || "unknown"}`
      );

      return res.status(200).json({
        success: true,
        reference: donation.reference,
        paymentStatus: "success",
      });
    }

    // ----------------------------------------------
    // PAYPAL CAPTURE DENIED
    // ----------------------------------------------

    if (eventType === "PAYMENT.CAPTURE.DENIED") {
      const capture = event.resource || {};

      const orderId = String(
        capture.supplementary_data?.related_ids?.order_id || ""
      ).trim();

      if (!orderId) {
        return res.status(200).json({
          success: true,
          message: "PayPal denial event received without an order ID.",
        });
      }

      const donation = await findDonationByProviderReference(
        orderId
      );

      if (!donation) {
        return res.status(404).json({
          success: false,
          message: "PayPal donation record was not found.",
        });
      }

      const amount = capture.amount?.value;
      const currency = normalizeCurrency(
        capture.amount?.currency_code
      );

      if (
        !amountsMatch(amount, donation.amount) ||
        currency !== normalizeCurrency(donation.currency)
      ) {
        return res.status(400).json({
          success: false,
          message: "PayPal denial details do not match the donation.",
        });
      }

      await markDonationFailed(
        donation.id,
        "PayPal confirmed that the payment capture was denied."
      );

      return res.status(200).json({
        success: true,
        reference: donation.reference,
        paymentStatus: "failed",
      });
    }

    // Other verified PayPal events require no donation action.
    return res.status(200).json({
      success: true,
      message: "PayPal event received; no donation action required.",
    });

  } catch (error) {
    console.error("PayPal webhook processing error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process PayPal payment notification.",
    });
  }
}

// ==================================================
// 5. DONATION PAYMENT STATUS
// GET /api/payments/status/:reference
// ==================================================

export async function getDonationPaymentStatus(req, res) {
  try {
    const reference = String(req.params.reference || "").trim();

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

    let paymentStatus = donation.payment_status;

    if (
      paymentStatus === "pending" &&
      donation.payment_method === "card"
    ) {
      try {
        const result = await processObPayTransaction(reference);
        paymentStatus = result.status;
      } catch (verificationError) {
        // A temporary verification failure is not proof of failure.
        console.error(
          "ObPay status verification error:",
          verificationError.message
        );
      }
    }

    if (
      paymentStatus === "pending" &&
      donation.payment_method === "paypal" &&
      donation.frequency === "monthly" &&
      donation.provider_reference
    ) {
      try {
        const result = await processPaypalSubscription(
          donation.provider_reference
        );
        paymentStatus = result.status;
      } catch (verificationError) {
        // A temporary verification failure is not proof of failure.
        console.error(
          "PayPal subscription status error:",
          verificationError.message
        );
      }
    }

    // PayPal is captured on the PayPal return route.
    // PayPal webhooks provide additional reconciliation.
    // Do not capture an unapproved order just because the
    // frontend polls this status endpoint.

    if (paymentStatus === "paid") {
      paymentStatus = "success";
    }

    return res.status(200).json({
      success: true,
      reference,
      paymentStatus,
      paymentMethod: donation.payment_method,
    });

  } catch (error) {
    console.error("Donation status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve donation status.",
    });
  }
}
