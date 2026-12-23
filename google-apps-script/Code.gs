// ===== PODEŠAVANJA (OVDJE UPIŠI SVOJE PODATKE) =====
const RECIPIENT_EMAILS = [
  "OVDJE_TVOJ_EMAIL@gmail.com"
  // Za više adresa dodaj zarez i novi red:
  // , "recruiter@tvojafirma.com"
];
const COMPANY_NAME = "CDL Recruiting";
// ===================================================

function doGet() {
  return ContentService
    .createTextOutput("CDL Driver Application Script is live!")
    .setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const data = parsePayload_(e);

    const firstName = pick_(data, ["firstname", "fname", "first"]);
    const middleName = pick_(data, ["middlename", "mname", "middle"]);
    const lastName = pick_(data, ["lastname", "lname", "last"]);
    const combinedName = [firstName, middleName, lastName].filter(Boolean).join(" ").trim();
    const fullName = combinedName || pick_(data, ["fullname", "name", "applicantname"]) || "New Driver";

    const email = pick_(data, ["email", "emailaddress"]);
    const phone = pick_(data, ["phonenumber", "phone", "tel", "mobile"]);
    const dob = pick_(data, ["dateofbirth", "dob", "birthdate"]);

    const street = pick_(data, ["streetaddress", "street", "address1", "address"]);
    const street2 = pick_(data, ["streetaddressline2", "street2", "address2", "apt"]);
    const city = pick_(data, ["city"]);
    const state = pick_(data, ["state"]);
    const zip = pick_(data, ["zipcode", "zip", "postalcode"]);
    const fullAddress = [
      [street, street2].filter(Boolean).join(", "),
      [city, state, zip].filter(Boolean).join(" ")
    ].filter(Boolean).join(" | ") || pick_(data, ["currentaddress", "fulladdress"]);

    const workAuth = pick_(data, [
      "areyoulegallyauthorizedtoworkintheunitedstates",
      "workauthorized", "workauthorization", "workauth", "legallyauthorized", "authorized"
    ]);
    const hasCdl = pick_(data, ["validclassacdl", "classacdl", "cdl", "hascdl"]);
    const accidents = pick_(data, ["wereyouinvolvedinanyaccidents", "accidents", "hadaccidents"]);
    const accidentDetails = pick_(data, ["accidentdetails", "accidentinfo", "details"]);
    const employed = pick_(data, ["currentlyemployed", "employed"]);
    const experience = pick_(data, ["yearsofdrivingexperience", "drivingexperience", "experience", "years"]);
    const company = pick_(data, ["companyname", "company"]) || COMPANY_NAME;
    const holidayRaw = pick_(data, ["holidaytheme"]);
    const isHoliday = holidayRaw ? holidayRaw.toLowerCase() !== "false" : true;
    const submittedAt = new Date();

    saveToSheet_({
      submittedAt, fullName, email, phone, dob, fullAddress,
      workAuth, hasCdl, accidents, accidentDetails, employed, experience
    });

    const recipients = RECIPIENT_EMAILS
      .map(function (addr) { return String(addr).trim(); })
      .filter(function (addr) { return addr && addr.indexOf("OVDJE_TVOJ_EMAIL") === -1 && addr.indexOf("@") !== -1; });

    const toList = recipients.length ? recipients.join(",") : Session.getEffectiveUser().getEmail();
    const subjectParts = ["New CDL-A: " + fullName];
    if (experience) subjectParts.push(experience);
    if (hasCdl) subjectParts.push("CDL: " + hasCdl);
    if (phone) subjectParts.push(phone);

    const htmlBody = buildEmailHtml_({
      company, fullName, email, phone, dob, fullAddress,
      workAuth, hasCdl, accidents, accidentDetails, employed, experience, isHoliday
    });

    const plainBody = [
      "New CDL Driver Application",
      "Name: " + fullName,
      "Phone: " + phone,
      "Email: " + email,
      "Date of Birth: " + dob,
      "Address: " + fullAddress,
      "Authorized to work in US: " + workAuth,
      "Valid Class A CDL: " + hasCdl,
      "Accidents: " + accidents + (accidentDetails ? " (" + accidentDetails + ")" : ""),
      "Currently Employed: " + employed,
      "Experience: " + experience
    ].join("\n");

    const mailOptions = {
      to: toList,
      subject: subjectParts.join(" | "),
      body: plainBody,
      htmlBody: htmlBody
    };
    if (email && email.indexOf("@") !== -1) {
      mailOptions.replyTo = email;
    }

    MailApp.sendEmail(mailOptions);
    return jsonOut_({ ok: true, success: true, status: "success", message: "Application received" });
  } catch (err) {
    return jsonOut_({ ok: false, success: false, status: "error", message: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function parsePayload_(e) {
  let obj = {};
  if (e && e.postData && e.postData.contents) {
    try {
      obj = JSON.parse(e.postData.contents);
    } catch (_) {
      obj = e.parameter || {};
    }
  } else if (e && e.parameter) {
    obj = e.parameter;
  }
  if (obj && typeof obj.payload === "string") {
    try { obj = Object.assign({}, obj, JSON.parse(obj.payload)); } catch (_) {}
  }
  if (obj && typeof obj.data === "object" && obj.data !== null) {
    obj = Object.assign({}, obj, obj.data);
  }
  return obj || {};
}

function pick_(obj, normalizedKeys) {
  const map = {};
  Object.keys(obj).forEach(function (k) {
    const norm = String(k).toLowerCase().replace(/[^a-z0-9]/g, "");
    const val = obj[k];
    if (val !== null && val !== undefined && String(val).trim() !== "") {
      map[norm] = String(val).trim();
    }
  });
  for (let i = 0; i < normalizedKeys.length; i++) {
    if (map[normalizedKeys[i]]) return map[normalizedKeys[i]];
  }
  return "";
}

function saveToSheet_(r) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      "Date / Time", "Full Name", "Phone", "Email", "Date of Birth",
      "Address", "US Work Auth", "Class A CDL", "Accidents",
      "Accident Details", "Currently Employed", "Experience"
    ]);
  }
  sheet.appendRow([
    r.submittedAt, r.fullName, r.phone, r.email, r.dob,
    r.fullAddress, r.workAuth, r.hasCdl, r.accidents,
    r.accidentDetails, r.employed, r.experience
  ]);
}

function esc_(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badge_(val, goodValues, neutral) {
  const clean = String(val || "N/A").trim();
  let bg = "#e0f2fe", fg = "#075985";
  if (!neutral) {
    const isGood = goodValues.indexOf(clean.toLowerCase()) !== -1;
    const isBad = clean && clean.toLowerCase() !== "n/a" && !isGood;
    bg = isGood ? "#dcfce7" : (isBad ? "#fee2e2" : "#f1f5f9");
    fg = isGood ? "#166534" : (isBad ? "#991b1b" : "#334155");
  }
  return '<span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:' + bg + ';color:' + fg + ';">' + esc_(clean) + '</span>';
}

function buildEmailHtml_(d) {
  const telDigits = String(d.phone || "").replace(/[^0-9+]/g, "");
  const callBtn = telDigits
    ? '<a href="tel:' + telDigits + '" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 24px;border-radius:8px;margin:0 8px 8px 0;">Call Driver: ' + esc_(d.phone) + '</a>'
    : "";
  const mailBtn = d.email
    ? '<a href="mailto:' + encodeURIComponent(d.email) + '" style="display:inline-block;background:#f1f5f9;color:#0f172a;text-decoration:none;font-weight:600;font-size:14px;padding:12px 18px;border-radius:8px;border:1px solid #cbd5e1;">Reply by Email</a>'
    : "";
  const accRow = d.accidentDetails
    ? '<tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;vertical-align:top;">Accident Details</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">' + esc_(d.accidentDetails) + '</td></tr>'
    : "";
  const topBar = d.isHoliday
    ? "background-color:#dc2626;background-image:linear-gradient(90deg,#dc2626,#16a34a,#f59e0b);"
    : "background-color:#ea580c;background-image:linear-gradient(90deg,#ea580c,#f59e0b);";

  return ''
    + '<div style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">'
    + '  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">'
    + '    <div style="height:5px;' + topBar + '"></div>'
    + '    <div style="background:#0b192c;color:#ffffff;padding:22px 24px;">'
    + '      <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#94a3b8;">' + esc_(d.company) + ' • New Application</div>'
    + '      <div style="font-size:24px;font-weight:700;margin-top:6px;">' + esc_(d.fullName) + '</div>'
    + '      <div style="font-size:14px;color:#cbd5e1;margin-top:4px;">Experience: <strong style="color:#fbbf24;">' + esc_(d.experience || "N/A") + '</strong></div>'
    + '    </div>'
    + '    <div style="padding:20px 24px;border-bottom:1px solid #e2e8f0;">'
    +        callBtn + mailBtn
    + '    </div>'
    + '    <div style="padding:18px 24px;">'
    + '      <table style="width:100%;border-collapse:collapse;">'
    + '        <tr><td style="padding:8px 0;color:#64748b;font-size:13px;">Valid Class A CDL</td><td style="padding:8px 0;text-align:right;">' + badge_(d.hasCdl, ["yes", "si", "sí"], false) + '</td></tr>'
    + '        <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">US Work Authorized</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">' + badge_(d.workAuth, ["yes", "si", "sí"], false) + '</td></tr>'
    + '        <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">Involved in Accidents?</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">' + badge_(d.accidents, ["no"], false) + '</td></tr>'
    + '        <tr><td style="padding:8px 0;color:#64748b;font-size:13px;border-top:1px solid #f1f5f9;">Currently Employed</td><td style="padding:8px 0;text-align:right;border-top:1px solid #f1f5f9;">' + badge_(d.employed, [], true) + '</td></tr>'
    + '      </table>'
    + '    </div>'
    + '    <div style="padding:0 24px 24px 24px;">'
    + '      <table style="width:100%;border-collapse:collapse;background:#f8fafc;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;">'
    + '        <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;width:36%;">Phone</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;font-weight:700;">' + esc_(d.phone || "—") + '</td></tr>'
    + '        <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Email</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">' + esc_(d.email || "—") + '</td></tr>'
    + '        <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Date of Birth</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">' + esc_(d.dob || "—") + '</td></tr>'
    + '        <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Address</td><td style="padding:10px 14px;color:#0f172a;font-size:14px;border-top:1px solid #e2e8f0;">' + esc_(d.fullAddress || "—") + '</td></tr>'
    +          accRow
    + '      </table>'
    + '    </div>'
    + '  </div>'
    + '</div>';
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
