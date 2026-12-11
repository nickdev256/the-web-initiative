// ==================================================
// DONATION EMAILS
// ==================================================
//
// When a donation is confirmed as paid and the donor wrote a message,
// the team gets an email with the donor's details and the message.
//
// Sent through Resend (https://resend.com). Settings on the server:
//
//   RESEND_API_KEY           Resend API key (required; without it no
//                            email is sent and the server logs why)
//   DONATION_NOTIFY_EMAIL    Who receives the emails. Several addresses
//                            can be separated by commas.
//                            Default: webinitiative26@gmail.com
//   EMAIL_FROM               Sender, e.g.
//                            "The Web Initiative <donations@yourdomain>"
//                            The domain must be verified in Resend.
//                            Default: Resend's test sender, which only
//                            delivers to the Resend account's own email.
//
// An email problem never affects the donation itself: errors are logged.

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_NOTIFY_EMAIL = "webinitiative26@gmail.com";
const DEFAULT_FROM = "The Web Initiative <onboarding@resend.dev>";
const SEND_TIMEOUT_MS = 10000;

function recipients() {
  return String(process.env.DONATION_NOTIFY_EMAIL || DEFAULT_NOTIFY_EMAIL)
    .split(",")
    .map((email) => email.trim())
    .filter(Boolean);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAmount(amount, currency) {
  const value = Number(amount);

  if (!Number.isFinite(value)) return `${amount} ${currency || ""}`.trim();

  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })} ${currency || "USD"}`;
}

function paymentLabel(method) {
  if (method === "card") return "Visa / Mastercard (ObPay)";
  if (method === "paypal") return "PayPal";
  return method || "Not recorded";
}

export function buildDonationMessageEmail(donation) {
  const name = donation.donor_name || donation.full_name || "A donor";
  const amount = formatAmount(donation.amount, donation.currency);
  const frequency = donation.frequency === "monthly" ? "Monthly" : "One-time";
  const message = String(donation.message || "").trim();

  const rows = [
    ["Donor", name],
    ["Email", donation.email || "Not given"],
    ["Phone", donation.phone || "Not given"],
    ["Amount", amount],
    ["Frequency", frequency],
    ["Gift", donation.cause || "General donation"],
    ["Paid with", paymentLabel(donation.payment_method)],
    ["Reference", donation.reference || ""],
  ];

  const subject = `New donation message from ${name} (${amount})`;

  const text = [
    `${name} gave ${amount} (${frequency.toLowerCase()}) and left this message:`,
    "",
    message,
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
  ].join("\n");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f7fb;font-family:Arial,Helvetica,sans-serif;color:#10243e;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="padding:20px 24px;background:#10243e;color:#ffffff;">
        <p style="margin:0;font-size:13px;opacity:.8;">The Web Initiative Ltd</p>
        <h1 style="margin:6px 0 0;font-size:20px;">New donation message</h1>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:15px;">
          <strong>${escapeHtml(name)}</strong> gave <strong>${escapeHtml(amount)}</strong>
          (${escapeHtml(frequency.toLowerCase())}) and left this message:
        </p>
        <blockquote style="margin:0 0 20px;padding:14px 16px;background:#eef6fc;border-left:4px solid #1768a5;border-radius:6px;font-size:15px;line-height:1.5;white-space:pre-wrap;">${escapeHtml(message)}</blockquote>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
          ${rows
            .map(
              ([label, value]) => `<tr>
            <td style="padding:6px 0;color:#64758b;width:110px;vertical-align:top;">${escapeHtml(label)}</td>
            <td style="padding:6px 0;">${escapeHtml(value)}</td>
          </tr>`
            )
            .join("\n          ")}
        </table>
      </div>
    </div>
  </body>
</html>`;

  return { subject, text, html, replyTo: donation.email || undefined };
}

// Emails the team about a paid donation that came with a message.
// Returns true when an email was sent.
export async function sendDonationMessageEmail(donation) {
  const message = String(donation?.message || "").trim();

  if (!message) return false;

  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    console.warn(
      `Donation ${donation.reference || donation.id} has a message, but RESEND_API_KEY is not set, so no email was sent.`
    );
    return false;
  }

  const email = buildDonationMessageEmail(donation);

  const response = await fetch(process.env.RESEND_API_URL || RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      // Resend ignores a repeat with the same key, so one donation is
      // never emailed twice
      "Idempotency-Key": `donation-message-${donation.id}`,
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || DEFAULT_FROM,
      to: recipients(),
      subject: email.subject,
      text: email.text,
      html: email.html,
      ...(email.replyTo ? { reply_to: email.replyTo } : {}),
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });

  if (!response.ok) {
    const details = await response.text().catch(() => "");
    throw new Error(
      `Resend refused the donation email (HTTP ${response.status}): ${details.slice(0, 300)}`
    );
  }

  return true;
}
