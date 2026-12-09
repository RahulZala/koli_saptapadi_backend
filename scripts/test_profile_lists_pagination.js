const assert = require("assert");
const pool = require("../src/config/database");
const blockRepository = require("../src/repositories/block.repository");
const privacyRepository = require("../src/repositories/privacy.repository");
const interestRepository = require("../src/repositories/interest.repository");
const shortlistRepository = require("../src/repositories/shortlist.repository");
const userService = require("../src/services/user.service");

const originals = {
  query: pool.query,
  execute: pool.execute,
  ensureBlockTable: blockRepository.ensureTable,
  ensurePrivacyColumns: privacyRepository.ensureColumns,
  getShortlistedIds: shortlistRepository.getShortlistedIds,
  getPairRequests: interestRepository.getPairRequests,
  shortlistTableInitialized: shortlistRepository.tableInitialized
};

const captured = {};
const makeRows = (count, offset = 0) =>
  Array.from({ length: count }, (_, index) => ({
    id: offset + index + 1,
    first_name: "Test",
    last_name: "Profile",
    sub_caste: "Test",
    dob: null,
    height: null,
    weight: null,
    marital_status: null,
    diet: null,
    manglik: null,
    occupation: null,
    work_city: null,
    highest_degree: null,
    degree: null,
    city_id: null,
    district_id: null,
    state_id: null,
    city: null,
    profile: null,
    is_verified: true,
    is_paid: index % 2 === 0,
    shortlisted_at: new Date().toISOString(),
    status: "pending",
    created_at: new Date().toISOString()
  }));

pool.query = async () => ({ rows: [] });
blockRepository.ensureTable = async () => {};
privacyRepository.ensureColumns = async () => {};
shortlistRepository.getShortlistedIds = async () => [];
interestRepository.getPairRequests = async () => [];
pool.execute = async (sql, params = []) => {
  if (sql.includes("SELECT gender FROM users")) {
    return [[{ gender: "Male" }], null];
  }
  if (sql.includes("FROM partner_preferences")) {
    return [[], null];
  }
  if (sql.includes("ORDER BY md5(u.id::text")) {
    captured.dashboard = params.slice(-2);
    captured.dashboardSql = sql;
    const offset = params[params.length - 1];
    return [makeRows(params[params.length - 2], offset), null];
  }
  if (sql.includes("FROM user_shortlists s")) {
    captured.shortlists = params;
    return [makeRows(params[1], params[2]), null];
  }
  if (sql.includes("FROM interests i")) {
    captured.interests = params;
    return [makeRows(params[1], params[2]), null];
  }
  throw new Error(`Unexpected profile-list query: ${sql}`);
};

async function run() {
  const firstDashboardPage = await userService.getDashboardProfiles(5, {}, 1);
  const firstPageIds = firstDashboardPage.data.profiles.map((profile) => profile.id);
  assert.strictEqual(firstPageIds.length, 10, "Dashboard must include opposite-gender profiles without preference matching");
  assert.strictEqual(new Set(firstPageIds).size, firstPageIds.length, "A dashboard page must not repeat profiles");

  const dashboard = await userService.getDashboardProfiles(5, {}, 2, 25);
  const secondPageIds = dashboard.data.profiles.map((profile) => profile.id);
  assert.strictEqual(
    firstPageIds.some((id) => secondPageIds.includes(id)),
    false,
    "Dashboard pages must not repeat profiles when the candidate set is unchanged"
  );
  assert.match(captured.dashboardSql, /SELECT\s+u\.id,/);
  assert.match(captured.dashboardSql, /FROM users u/);
  assert.doesNotMatch(captured.dashboardSql, /WITH candidate_profiles|FROM candidate_profiles/);
  assert.match(captured.dashboardSql, /WHERE u\.gender = \$1/);
  assert.doesNotMatch(captured.dashboardSql, /partner_preferences|age_min|age_max|preferred_/);
  assert.match(captured.dashboardSql, /ORDER BY md5\(u\.id::text \|\| ':' \|\| \$2::text\)/);
  assert.deepStrictEqual(captured.dashboard, [11, 10], "Dashboard must cap pages at 10");
  assert.strictEqual(dashboard.data.limit, 10);
  assert.strictEqual(dashboard.data.profiles.length, 10);
  assert.strictEqual(dashboard.data.has_more, true);
  assert.strictEqual(dashboard.data.profiles[0].is_paid, true);
  assert.strictEqual(dashboard.data.profiles[1].is_paid, false);

  const shortlists = await shortlistRepository.getShortlistedProfiles(5, 2, 25);
  assert.deepStrictEqual(captured.shortlists, [5, 11, 10], "Shortlist page 2 must offset 10");
  assert.strictEqual(shortlists.limit, 10);
  assert.strictEqual(shortlists.profiles.length, 10);
  assert.strictEqual(shortlists.has_more, true);

  const interests = await interestRepository.getInterestsList(5, 0, 2, 25);
  assert.deepStrictEqual(captured.interests, [5, 11, 10], "Interest page 2 must offset 10");
  assert.strictEqual(interests.limit, 10);
  assert.strictEqual(interests.profiles.length, 10);
  assert.strictEqual(interests.has_more, true);

  console.log("Profile-list pagination tests passed");
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    pool.query = originals.query;
    pool.execute = originals.execute;
    blockRepository.ensureTable = originals.ensureBlockTable;
    privacyRepository.ensureColumns = originals.ensurePrivacyColumns;
    shortlistRepository.getShortlistedIds = originals.getShortlistedIds;
    interestRepository.getPairRequests = originals.getPairRequests;
    shortlistRepository.tableInitialized = originals.shortlistTableInitialized;
  });
