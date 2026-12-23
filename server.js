"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const INDEX_PATH = path.join(PUBLIC_DIR, "index.html");

const APPS_SCRIPT_URL = (process.env.APPS_SCRIPT_URL || "").trim();
const RESEND_API_KEY = (process.env.RESEND_API_KEY || "").trim();
const RESEND_FROM = (process.env.RESEND_FROM || "").trim();
const RECIPIENT_EMAILS = (process.env.RECIPIENT_EMAILS || "")
  .split(/[,\s;]+/)
  .map((e) => e.trim())
  .filter((e) => e && e.includes("@"));
const COMPANY_NAME = (process.env.COMPANY_NAME || "").trim();
const HOLIDAY_THEME = String(process.env.HOLIDAY_THEME || "true").toLowerCase() !== "false";

const MAX_BODY_BYTES = 64 * 1024;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 8;
const rateHits = new Map();

// Periodically prune stale IP entries
setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [ip, timestamps] of rateHits.entries()) {
    const fresh = timestamps.filter((t) => t > cutoff);
    if (fresh.length === 0) {
      rateHits.delete(ip);
    } else {
      rateHits.set(ip, fresh);
    }
  }
}, 5 * 60 * 1000).unref();

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#0b192c"/>
  <rect x="16" y="18" width="32" height="24" rx="5" fill="#e2e8f0"/>
  <rect x="20" y="22" width="24" height="10" rx="2" fill="#0f172a"/>
  <rect x="22" y="35" width="20" height="5" rx="1.5" fill="#475569"/>
  <circle cx="20" cy="40" r="3" fill="#fbbf24"/>
  <circle cx="44" cy="40" r="3" fill="#fbbf24"/>
  <rect x="14" y="42" width="36" height="5" rx="2" fill="#1e293b"/>
  <rect x="18" y="47" width="8" height="6" rx="2" fill="#020617"/>
  <rect x="38" y="47" width="8" height="6" rx="2" fill="#020617"/>
</svg>`;

const US_STATES = new Set([
  "AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN",
  "IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH",
  "NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT",
  "VT","VA","WA","WV","WI","WY"
]);

const ALLOWED_EXPERIENCE = new Set(["0 - 2 year", "3 - 4 year", "More than 4 yrs"]);

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  setSecurityHeaders(res);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "unknown";
}

function isRateLimited(ip) {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const fresh = (rateHits.get(ip) || []).filter((t) => t > cutoff);
  if (fresh.length >= RATE_MAX_REQUESTS) {
    rateHits.set(ip, fresh);
    return true;
  }
  fresh.push(now);
  rateHits.set(ip, fresh);
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        const err = new Error("Invalid JSON body");
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function cleanStr(val, maxLen = 200) {
  return String(val || "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function cleanMultiline(val, maxLen = 1000) {
  return String(val || "").trim().slice(0, maxLen);
}

function formatUsPhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10) return "";
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function isValidDob(dobStr) {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dobStr);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  const now = new Date();
  if (year < 1920 || year > now.getFullYear()) return false;
  if (month < 1 || month > 12) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return false;
  }
  return d.getTime() < now.getTime();
}

function validateApplication(raw) {
  const errors = [];
  const data = {
    firstName: cleanStr(raw.firstName, 80),
    middleName: cleanStr(raw.middleName, 80),
    lastName: cleanStr(raw.lastName, 80),
    email: cleanStr(raw.email, 160).toLowerCase(),
    phone: formatUsPhone(raw.phone),
    dateOfBirth: cleanStr(raw.dateOfBirth, 20),
    streetAddress: cleanStr(raw.streetAddress, 180),
    streetAddressLine2: cleanStr(raw.streetAddressLine2, 180),
    city: cleanStr(raw.city, 100),
    state: cleanStr(raw.state, 10).toUpperCase(),
    zipCode: cleanStr(raw.zipCode, 20),
    workAuthorized: cleanStr(raw.workAuthorized, 10),
    classACdl: cleanStr(raw.classACdl, 10),
    accidents: cleanStr(raw.accidents, 10),
    accidentDetails: cleanMultiline(raw.accidentDetails, 1000),
    currentlyEmployed: cleanStr(raw.currentlyEmployed, 10),
    drivingExperience: cleanStr(raw.drivingExperience, 40)
  };

  if (!data.firstName) errors.push("First Name is required.");
  if (!data.lastName) errors.push("Last Name is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) errors.push("Valid Email Address is required.");
  if (!data.phone) errors.push("Valid 10-digit US Phone Number is required.");
  if (!isValidDob(data.dateOfBirth)) errors.push("Valid Date of Birth (MM-DD-YYYY) is required.");
  if (!data.streetAddress) errors.push("Street Address is required.");
  if (!data.city) errors.push("City is required.");
  if (!US_STATES.has(data.state)) errors.push("Valid State is required.");
  if (!/^\d{5}(-\d{4})?$/.test(data.zipCode)) errors.push("Valid Zip Code is required.");
  if (!["Yes", "No"].includes(data.workAuthorized)) errors.push("Work authorization answer is required.");
  if (!["Yes", "No"].includes(data.classACdl)) errors.push("Class A CDL answer is required.");
  if (!["Yes", "No"].includes(data.accidents)) errors.push("Accidents answer is required.");
  if (data.accidents !== "Yes") data.accidentDetails = "";
  if (!["Yes", "No"].includes(data.currentlyEmployed)) errors.push("Employment answer is required.");
  if (!ALLOWED_EXPERIENCE.has(data.drivingExperience)) errors.push("Driving experience selection is required.");

  return { valid: errors.length === 0, errors, data };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badgeHtml(val, goodValues, neutral) {
  const clean = String(val || "N/A").trim();
  let bg = "#e0f2fe";
  let fg = "#075985";
  if (!neutral) {
    const isGood = goodValues.includes(clean.toLowerCase());
    bg = isGood ? "#dcfce7" : "#fee2e2";
    fg = isGood ? "#166534" : "#991b1b";
  }
  return `<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:${bg};color:${fg};">${escapeHtml(clean)}</span>`;
}

function buildEmailHtml(d) {
  const fullName = [d.firstName, d.middleName, d.lastName].filter(Boolean).join(" ");
  const fullAddress = [
    [d.streetAddress, d.streetAddressLine2].filter(Boolean).join(", "),
    [d.city, d.state, d.zipCode].filter(Boolean).join(" ")
  ].filter(Boolean).join(" | ");
  const telDigits = d.phone.replace(/\D/g, "");
  const topBar = HOLIDAY_THEME
    ? "background-color:#dc2626;background-image:linear-gradient(90deg,#dc2626,#16a34a,#f59e0b);"
    : "background-color:#ea580c;background-image:linear-gradient(90deg,#ea580c,#f59e0b);";
  const label = COMPANY_NAME || "CDL Recruiting";
  const accRow = d.accidentDetails
    ? `<tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;vertical-align:top;">Accident Details</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">${escapeHtml(d.accidentDetails)}</td></tr>`
    : "";

  return `
  <div style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <div style="height:5px;${topBar}"></div>
      <div style="background:#0b192c;color:#ffffff;padding:22px 24px;">
        <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#94a3b8;">${escapeHtml(label)} &bull; New Application</div>
        <div style="font-size:24px;font-weight:700;margin-top:6px;">${escapeHtml(fullName)}</div>
        <div style="font-size:14px;color:#cbd5e1;margin-top:4px;">Experience: <strong style="color:#fbbf24;">${escapeHtml(d.drivingExperience)}</strong></div>
      </div>
      <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;">
        <a href="tel:+1${telDigits}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 24px;border-radius:8px;margin:0 8px 8px 0;">Call Driver: ${escapeHtml(d.phone)}</a>
        <a href="mailto:${encodeURIComponent(d.email)}" style="display:inline-block;background:#f1f5f9;color:#0f172a;text-decoration:none;font-weight:600;font-size:14px;padding:12px 18px;border-radius:8px;border:1px solid #cbd5e1;">Reply by Email</a>
      </div>
      <div style="padding:18px 24px;">
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:8px 0;color:#64748b;font-size:13px;">Valid Class A CDL</td><td style="padding:8px 0;text-align:right;">${badgeHtml(d.classACdl, ["yes"], false)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">US Work Authorized</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">${badgeHtml(d.workAuthorized, ["yes"], false)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">Involved in Accidents?</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">${badgeHtml(d.accidents, ["no"], false)}</td></tr>
          <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">Currently Employed</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">${badgeHtml(d.currentlyEmployed, [], true)}</td></tr>
        </table>
      </div>
      <div style="padding:0 24px 24px 24px;">
        <table style="width:100%;border-collapse:collapse;background:#f8fafc;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;width:36%;">Phone</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;font-weight:700;">${escapeHtml(d.phone)}</td></tr>
          <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Email</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">${escapeHtml(d.email)}</td></tr>
          <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Date of Birth</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">${escapeHtml(d.dateOfBirth)}</td></tr>
          <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Address</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">${escapeHtml(fullAddress)}</td></tr>
          ${accRow}
        </table>
      </div>
    </div>
  </div>`;
}

function buildPlainText(d) {
  const fullName = [d.firstName, d.middleName, d.lastName].filter(Boolean).join(" ");
  const fullAddress = [
    [d.streetAddress, d.streetAddressLine2].filter(Boolean).join(", "),
    [d.city, d.state, d.zipCode].filter(Boolean).join(" ")
  ].filter(Boolean).join(" | ");
  return [
    "New CDL-A Driver Application",
    `Name: ${fullName}`,
    `Phone: ${d.phone}`,
    `Email: ${d.email}`,
    `Date of Birth: ${d.dateOfBirth}`,
    `Address: ${fullAddress}`,
    `US Work Authorized: ${d.workAuthorized}`,
    `Valid Class A CDL: ${d.classACdl}`,
    `Accidents: ${d.accidents}${d.accidentDetails ? " (" + d.accidentDetails + ")" : ""}`,
    `Currently Employed: ${d.currentlyEmployed}`,
    `Driving Experience: ${d.drivingExperience}`
  ].join("\n");
}

async function sendViaAppsScript(d) {
  const payload = {
    firstName: d.firstName,
    middleName: d.middleName,
    lastName: d.lastName,
    email: d.email,
    phone: d.phone,
    dateOfBirth: d.dateOfBirth,
    streetAddress: d.streetAddress,
    streetAddressLine2: d.streetAddressLine2,
    city: d.city,
    state: d.state,
    zipCode: d.zipCode,
    workAuthorized: d.workAuthorized,
    workAuthorization: d.workAuthorized,
    classACdl: d.classACdl,
    accidents: d.accidents,
    accidentDetails: d.accidentDetails,
    currentlyEmployed: d.currentlyEmployed,
    drivingExperience: d.drivingExperience,
    companyName: COMPANY_NAME,
    holidayTheme: HOLIDAY_THEME ? "true" : "false"
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}: ${text.slice(0, 180)}`);
    }
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      throw new Error(
        "Apps Script returned HTML instead of JSON. Check that the deployment URL ends in /exec and 'Who has access' is set to 'Anyone'."
      );
    }
    if (parsed && (parsed.ok === false || parsed.success === false)) {
      throw new Error(parsed.message || "Apps Script rejected the submission.");
    }
    return true;
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaResend(d) {
  const fullName = [d.firstName, d.middleName, d.lastName].filter(Boolean).join(" ");
  const subject = `New CDL-A: ${fullName} | ${d.drivingExperience} | CDL: ${d.classACdl} | ${d.phone}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: RECIPIENT_EMAILS,
        reply_to: d.email,
        subject,
        html: buildEmailHtml(d),
        text: buildPlainText(d)
      }),
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Resend HTTP ${res.status}: ${text.slice(0, 180)}`);
    }
    return true;
  } finally {
    clearTimeout(timer);
  }
}

function serveIndex(res) {
  fs.readFile(INDEX_PATH, "utf8", (err, html) => {
    if (err) {
      setSecurityHeaders(res);
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Application file not found.");
      return;
    }
    setSecurityHeaders(res);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache"
    });
    res.end(html);
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = reqUrl.pathname;

  if (req.method === "GET" && pathname === "/health") {
    return sendJson(res, 200, {
      status: "ok",
      appsScriptConfigured: Boolean(APPS_SCRIPT_URL),
      resendConfigured: Boolean(RESEND_API_KEY && RESEND_FROM && RECIPIENT_EMAILS.length > 0)
    });
  }

  if (req.method === "GET" && pathname === "/api/config") {
    return sendJson(res, 200, {
      companyName: COMPANY_NAME,
      holidayTheme: HOLIDAY_THEME
    });
  }

  if (req.method === "GET" && pathname === "/favicon.ico") {
    setSecurityHeaders(res);
    res.writeHead(200, {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400"
    });
    res.end(FAVICON_SVG);
    return;
  }

  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    return serveIndex(res);
  }

  if (req.method === "POST" && pathname === "/api/apply") {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      return sendJson(res, 429, {
        ok: false,
        error: "Too many submissions from this connection. Please wait a few minutes and try again."
      });
    }

    let raw;
    try {
      raw = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }

    // Anti-spam honeypot: silently accept bot requests
    if (raw && String(raw._honey || "").trim() !== "") {
      return sendJson(res, 200, { ok: true });
    }

    const { valid, errors, data } = validateApplication(raw || {});
    if (!valid) {
      return sendJson(res, 400, { ok: false, error: errors[0], errors });
    }

    const useAppsScript = Boolean(APPS_SCRIPT_URL);
    const useResend = Boolean(RESEND_API_KEY && RESEND_FROM && RECIPIENT_EMAILS.length > 0);

    if (!useAppsScript && !useResend) {
      console.error("[apply] No delivery provider configured (set APPS_SCRIPT_URL or RESEND_API_KEY + RESEND_FROM + RECIPIENT_EMAILS).");
      return sendJson(res, 503, {
        ok: false,
        error: "Application delivery is not configured yet. Please contact the recruiter directly."
      });
    }

    const results = [];
    if (useAppsScript) {
      try {
        await sendViaAppsScript(data);
        results.push("apps_script:ok");
      } catch (err) {
        console.error("[apply] Apps Script failed:", err.message);
        results.push(`apps_script:err:${err.message}`);
      }
    }

    if (useResend) {
      try {
        await sendViaResend(data);
        results.push("resend:ok");
      } catch (err) {
        console.error("[apply] Resend failed:", err.message);
        results.push(`resend:err:${err.message}`);
      }
    }

    const anyOk = results.some((r) => r.endsWith(":ok"));
    if (!anyOk) {
      return sendJson(res, 502, {
        ok: false,
        error: "Could not deliver your application right now. Please try again in a moment."
      });
    }

    console.log(`[apply] Delivered (${results.filter((r) => r.endsWith(":ok")).join(", ")}) at ${new Date().toISOString()}`);
    return sendJson(res, 200, { ok: true });
  }

  // Fallback: redirect unknown GET paths to /
  if (req.method === "GET") {
    res.writeHead(302, { Location: "/" });
    res.end();
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
});

server.listen(PORT, HOST, () => {
  console.log(`CDL Driver Application server listening on http://${HOST}:${PORT}`);
  console.log(`Apps Script configured: ${Boolean(APPS_SCRIPT_URL)}`);
  console.log(`Resend configured: ${Boolean(RESEND_API_KEY && RESEND_FROM && RECIPIENT_EMAILS.length > 0)}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
