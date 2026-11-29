const assert = require("assert");
const app = require("../src/app");
const { formatDateTimeInTimezone, getCurrentDateTime } = require("../src/utils/dates");

const utcTimestamp = "2026-07-07T02:18:54.000Z";
const expectedIstTimestamp = "2026-07-07 07:48:54";

assert.strictEqual(formatDateTimeInTimezone(utcTimestamp), expectedIstTimestamp);
assert.strictEqual(
  app.get("json replacer")("created_at", utcTimestamp),
  expectedIstTimestamp
);
assert.strictEqual(
  app.get("json replacer")("date_of_birth", "1990-07-07"),
  "1990-07-07",
  "Date-only values must not be changed"
);
assert.match(getCurrentDateTime(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

console.log("API timestamp formatting tests passed");
