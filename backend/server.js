
import "dotenv/config";

import express from "express";
import cors from "cors";

import { supabase } from "./config/supabase.js";
import paymentRoutes from "./routes/paymentRoutes.js";

const app = express();
const PORT = process.env.PORT || 5000;

// ==================================================
// CORS CONFIGURATION
// ==================================================

const defaultOrigins = [
  "https://www.thewebinitiativeltd.org",
  "https://thewebinitiativeltd.org",
  "http://localhost:5173",
];

const configuredOrigins = (
  process.env.CORS_ORIGINS ||
  process.env.FRONTEND_URL ||
  ""
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const allowedOrigins = [
  ...new Set([
    ...defaultOrigins,
    ...configuredOrigins,
  ]),
];

console.log("Allowed frontend origins:", allowedOrigins);

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server requests without an Origin header.
      if (!origin) {
        return callback(null, true);
      }

      const normalizedOrigin = origin
        .trim()
        .replace(/\/+$/, "");

      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }

      console.warn("Blocked CORS origin:", normalizedOrigin);

      return callback(
        new Error("Origin not allowed by CORS.")
      );
    },

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],

    allowedHeaders: [
      "Content-Type",
      "Authorization",

      // Nylon Pay webhook signature.
      "X-Nylon-Signature",

      // PayPal webhook verification headers.
      "Paypal-Auth-Algo",
      "Paypal-Cert-Url",
      "Paypal-Transmission-Id",
      "Paypal-Transmission-Sig",
      "Paypal-Transmission-Time",
    ],

    credentials: false,
    optionsSuccessStatus: 204,
  })
);

// ==================================================
// REQUEST PARSING
// ==================================================

// Preserve the exact raw JSON request body.
// Nylon Pay webhook signature verification may need it.

app.use(
  express.json({
    limit: "100kb",

    verify(req, res, buffer) {
      req.rawBody = Buffer.from(buffer);
    },
  })
);

// Support URL-encoded requests.

app.use(
  express.urlencoded({
    extended: true,
    limit: "100kb",
  })
);

// ==================================================
// ROOT ROUTE
// ==================================================

app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "THE WEB INITIATIVE LIMITED API is running.",

    paymentGateways: [
      "Nylon Pay",
      "PayPal",
    ],
  });
});

// ==================================================
// HEALTH CHECK
// ==================================================

app.get("/api/health", async (req, res) => {
  try {
    const { error } = await supabase
      .from("donations")
      .select("id")
      .limit(1);

    if (error) {
      throw error;
    }

    return res.status(200).json({
      success: true,
      message: "Backend and Supabase are connected.",

      services: {
        backend: "running",
        database: "connected",
      },
    });
  } catch (error) {
    console.error("Health check failed:", error);

    return res.status(503).json({
      success: false,
      message:
        "Backend is running, but Supabase is not ready.",
    });
  }
});

// ==================================================
// PAYMENT ROUTES
// ==================================================

app.use("/api/payments", paymentRoutes);

// ==================================================
// 404 HANDLER
// ==================================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API route not found.",
    path: req.originalUrl,
  });
});

// ==================================================
// GLOBAL ERROR HANDLER
// ==================================================

app.use((error, req, res, next) => {
  console.error("Backend error:", error);

  if (res.headersSent) {
    return next(error);
  }

  let status = 500;

  if (error.message === "Origin not allowed by CORS.") {
    status = 403;
  } else if (error.type === "entity.parse.failed") {
    status = 400;
  } else if (error.type === "entity.too.large") {
    status = 413;
  }

  return res.status(status).json({
    success: false,

    message:
      process.env.NODE_ENV === "production"
        ? status === 400
          ? "Invalid JSON request body."
          : status === 413
            ? "Request body is too large."
            : status === 403
              ? "Request origin is not allowed."
              : "An internal server error occurred."
        : error.message,
  });
});

// ==================================================
// START SERVER
// ==================================================

app.listen(PORT, () => {
  console.log(
    `THE WEB INITIATIVE backend running on port ${PORT}`
  );

  console.log(
    "Active payment gateways: Nylon Pay and PayPal"
  );
});
