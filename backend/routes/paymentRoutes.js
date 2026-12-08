
import { Router } from "express";

import {
  createCheckout,
  nylonpayCallback,
  nylonpayWebhook,
  paypalReturn,
  paypalWebhook,
  getDonationPaymentStatus,
} from "../controllers/paymentController.js";

const router = Router();

// ==================================================
// DONATION CHECKOUT
// ==================================================

// POST /api/payments/checkout
// Creates a pending donation and starts provider checkout.

router.post("/checkout", createCheckout);

// ==================================================
// NYLON PAY — VISA / MASTERCARD
// ==================================================

// GET /api/payments/nylonpay/callback
// Donor returns from Nylon Pay hosted checkout.

router.get(
  "/nylonpay/callback",
  nylonpayCallback
);

// POST /api/payments/nylonpay/webhook
// Nylon Pay sends server-to-server payment notifications.

router.post(
  "/nylonpay/webhook",
  nylonpayWebhook
);

// ==================================================
// PAYPAL
// ==================================================

// GET /api/payments/paypal/return
// Donor returns after approving PayPal payment.

router.get(
  "/paypal/return",
  paypalReturn
);

// POST /api/payments/paypal/webhook
// PayPal sends payment event notifications.

router.post(
  "/paypal/webhook",
  paypalWebhook
);

// ==================================================
// DONATION PAYMENT STATUS
// ==================================================

// GET /api/payments/status/:reference
// Returns the current donation payment status.

router.get(
  "/status/:reference",
  getDonationPaymentStatus
);

export default router;
