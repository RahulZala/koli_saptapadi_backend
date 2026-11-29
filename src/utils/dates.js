/**
 * Date and timezone helper functions matching PHP User.php behavior
 */
const env = require("../config/env");
const formatters = new Map();

function formatDateTimeInTimezone(value, timeZone = env.TIMEZONE) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    });
    formatters.set(timeZone, formatter);
  }

  const parts = Object.fromEntries(
    formatter.formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function getCurrentDate() {
  return formatDateTimeInTimezone(new Date()).slice(0, 10);
}

function getCurrentDateTime() {
  return formatDateTimeInTimezone(new Date());
}

function getExpiryDateTimeMinutes(minutes = 5) {
  return new Date(Date.now() + minutes * 60 * 1000);
}

function calculateAge(dob) {
  if (!dob) return null;
  const dobDate = new Date(dob);
  if (isNaN(dobDate.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dobDate.getFullYear();
  const m = today.getMonth() - dobDate.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dobDate.getDate())) {
    age--;
  }
  return age;
}

function timeAgo(datetimeStr) {
  if (!datetimeStr) return "";
  let timestamp;
  if (datetimeStr instanceof Date) {
    timestamp = datetimeStr.getTime() / 1000;
  } else {
    const str = String(datetimeStr).trim();
    const isoStr = str.includes("T") ? str : str.replace(" ", "T");
    const dateObj = new Date(isoStr.endsWith("Z") ? isoStr : isoStr + "Z");
    timestamp = isNaN(dateObj.getTime()) ? new Date(datetimeStr).getTime() / 1000 : dateObj.getTime() / 1000;
  }
  const currentTime = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, currentTime - timestamp);

  if (diff < 10) {
    return "Just now";
  } else if (diff < 60) {
    return `${diff} sec ago`;
  } else if (diff < 3600) {
    return `${Math.floor(diff / 60)} min ago`;
  } else if (diff < 86400) {
    return `${Math.floor(diff / 3600)} hours ago`;
  } else if (diff < 604800) {
    return `${Math.floor(diff / 86400)} days ago`;
  } else if (diff < 2592000) {
    return `${Math.floor(diff / 604800)} weeks ago`;
  } else if (diff < 31536000) {
    return `${Math.floor(diff / 2592000)} months ago`;
  } else {
    return `${Math.floor(diff / 31536000)} years ago`;
  }
}

module.exports = {
  getCurrentDate,
  getCurrentDateTime,
  getExpiryDateTimeMinutes,
  formatDateTimeInTimezone,
  calculateAge,
  timeAgo
};
