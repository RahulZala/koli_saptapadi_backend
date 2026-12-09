const INDIA_TIME_ZONE = "Asia/Kolkata";

function getDateInTimeZone(date = new Date(), timeZone = INDIA_TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isValidDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isBirthdayOnDate(dob, date) {
  if (!dob || !isValidDateOnly(date)) return false;
  let dateOfBirth;
  if (dob instanceof Date) {
    if (Number.isNaN(dob.getTime())) return false;
    const year = String(dob.getFullYear()).padStart(4, "0");
    const month = String(dob.getMonth() + 1).padStart(2, "0");
    const day = String(dob.getDate()).padStart(2, "0");
    dateOfBirth = `${year}-${month}-${day}`;
  } else {
    dateOfBirth = String(dob).slice(0, 10);
  }
  if (!isValidDateOnly(dateOfBirth)) return false;
  return dateOfBirth.slice(5) === date.slice(5);
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeFcmToken(token) {
  if (typeof token !== "string") return "";
  const normalized = token.trim().replace(/^["']+|["']+$/g, "");
  return normalized === "null" || normalized === "undefined" ? "" : normalized;
}

module.exports = {
  INDIA_TIME_ZONE,
  getDateInTimeZone,
  isValidDateOnly,
  isBirthdayOnDate,
  escapeXml,
  normalizeFcmToken
};
