import { Router } from "express";

import {
  createCheckout,
  obpayWebhook,
  getDonationPaymentStatus,
} from "../controllers/paymentController.js";

const router = Router();

router.post("/checkout", createCheckout);
router.post("/obpay/webhook", obpayWebhook);
router.get("/status/:reference", getDonationPaymentStatus);

export default router;