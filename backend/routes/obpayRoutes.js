
import express from "express";
import crypto from "node:crypto";

import {
  createNylonPayCheckout,
  createNylonPayMobileMoney,
} from "../services/nylonpayService.js";

const router = express.Router();

// ==================================================
// NYLON PAY CHECKOUT
// POST /api/payments/checkout
// ==================================================

router.post("/checkout", async (req, res) => {
  try {
    const {
      amount,
      currency,
      customer_name,
      customer_email,
      phone,
      payment_method,
    } = req.body || {};

    // ----------------------------------------------
    // VALIDATION
    // ----------------------------------------------

    const supportedCurrencies = ["USD", "UGX"];
    const supportedMethods = ["card", "mobile_money"];

    const cleanCurrency = String(currency || "")
      .trim()
      .toUpperCase();

    const cleanMethod = String(payment_method || "")
      .trim()
      .toLowerCase();

    const numericAmount = Number(amount);

    if (!amount || !customer_name || !cleanMethod) {
      return res.status(400).json({
        success: false,
        error:
          "Amount, customer name and payment method are required.",
      });
    }

    if (!supportedCurrencies.includes(cleanCurrency)) {
      return res.status(400).json({
        success: false,
        error: "Use USD for cards or UGX for mobile money.",
      });
    }

    if (!supportedMethods.includes(cleanMethod)) {
      return res.status(400).json({
        success: false,
        error: "Choose card or mobile money.",
      });
    }

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Enter a valid payment amount.",
      });
    }

    if (
      cleanMethod === "card" &&
      cleanCurrency !== "USD"
    ) {
      return res.status(400).json({
        success: false,
        error: "Card payments must use USD.",
      });
    }

    if (
      cleanMethod === "mobile_money" &&
      cleanCurrency !== "UGX"
    ) {
      return res.status(400).json({
        success: false,
        error: "Mobile money payments must use UGX.",
      });
    }

    if (
      cleanMethod === "mobile_money" &&
      !String(phone || "").trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "A phone number is required for mobile money.",
      });
    }

    if (
      cleanMethod === "card" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        String(customer_email || "").trim()
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "A valid email address is required for card payments.",
      });
    }

    // ----------------------------------------------
    // CREATE PAYMENT REFERENCE
    // ----------------------------------------------

    const reference = `TWI-${crypto.randomUUID()}`;

    // The service requires a donation record with an ID.
    // This standalone route does not create that record.
    // It must be connected to your donations table before
    // it can initialize a real donation checkout.

    return res.status(400).json({
      success: false,
      error:
        "Connect this route to the donation database controller before creating payments.",
      reference,
    });

  } catch (error) {
    console.error("Nylon Pay checkout error:", error.message);

    return res.status(500).json({
      success: false,
      error: "Payment initialization failed.",
    });
  }
});

export default router;
