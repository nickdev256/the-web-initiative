
import { Router } from "express";

import {
  createCheckout,
  obpayWebhook,
  paypalReturn,
  paypalSubscriptionReturn,
  paypalWebhook,
  getDonationPaymentStatus,
} from "../controllers/paymentController.js";

const router = Router();

// Create ObPay or PayPal checkout
router.post("/checkout", createCheckout);

// ObPay Visa/Mastercard webhook
router.post("/obpay/webhook", obpayWebhook);

// PayPal return after donor approval
router.get("/paypal/return", paypalReturn);

// PayPal return after donor approves a monthly subscription
router.get("/paypal/subscription/return", paypalSubscriptionReturn);

// PayPal webhook
router.post("/paypal/webhook", paypalWebhook);

// Check donation status
router.get("/status/:reference", getDonationPaymentStatus);

export default router;
