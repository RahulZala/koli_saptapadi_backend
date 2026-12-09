const { timingSafeEqual } = require("crypto");

function isValidCronAuthorization(authorization, expectedSecret) {
  if (typeof authorization !== "string" || typeof expectedSecret !== "string" || !expectedSecret) {
    return false;
  }

  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) return false;

  const received = Buffer.from(match[1]);
  const expected = Buffer.from(expectedSecret);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

module.exports = { isValidCronAuthorization };
