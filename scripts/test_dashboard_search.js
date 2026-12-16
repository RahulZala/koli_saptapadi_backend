const assert = require("assert");
const pool = require("../src/config/database");
const blockRepository = require("../src/repositories/block.repository");
const privacyRepository = require("../src/repositories/privacy.repository");
const interestRepository = require("../src/repositories/interest.repository");
const shortlistRepository = require("../src/repositories/shortlist.repository");
const profileSuggestionNotificationService = require("../src/services/profile-suggestion-notification.service");
const userService = require("../src/services/user.service");

const originals = {
  query: pool.query,
  execute: pool.execute,
  ensureBlockTable: blockRepository.ensureTable,
  ensurePrivacyColumns: privacyRepository.ensureColumns,
  getShortlistedIds: shortlistRepository.getShortlistedIds,
  getPairRequests: interestRepository.getPairRequests,
  notifyForNewProfile: profileSuggestionNotificationService.notifyForNewProfile
};

const captured = [];
const suggestionNotifications = [];
let pairRequests = [];
const profileRow = {
  id: 1,
  profile_code: "KOLI 001",
  first_name: "Asha",
  last_name: "Patel",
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
  is_paid: false
};

pool.query = async () => ({ rows: [] });
blockRepository.ensureTable = async () => {};
privacyRepository.ensureColumns = async () => {};
shortlistRepository.getShortlistedIds = async () => [];
interestRepository.getPairRequests = async () => pairRequests;
profileSuggestionNotificationService.notifyForNewProfile = async (userId, profiles) => {
  suggestionNotifications.push({ userId, profiles });
};
pool.execute = async (sql, params = []) => {
  if (sql.includes("SELECT gender FROM users")) {
    return [[{ gender: "Male" }], null];
  }
  if (sql.includes("FROM partner_preferences")) {
    return [[], null];
  }
  if (sql.includes("FROM users u")) {
    captured.push({ sql, params });
    return [sql.includes("AND 1 = 0") ? [] : [{ ...profileRow }], null];
  }
  if (sql.includes("DELETE FROM profile_views")) {
    return [[], null];
  }
  throw new Error(`Unexpected dashboard search query: ${sql}`);
};

async function run() {
  const idResult = await userService.getDashboardProfiles(5, { search: "koli 001" }, 1);
  const idQuery = captured[captured.length - 1];
  assert.doesNotMatch(idQuery.sql, /WITH candidate_profiles|FROM candidate_profiles/);
  assert.match(idQuery.sql, /FROM users u/);
  assert.match(idQuery.sql, /u\.id = \$3/);
  assert.strictEqual(idQuery.params[2], 1, "Koli ID search should resolve to the matching user ID");
  assert.match(idQuery.sql, /'KOLI ' \|\| LPAD\(u\.id::text, 3, '0'\) AS profile_code/);
  assert.doesNotMatch(idQuery.sql, /FROM profile_views pv/);
  assert.strictEqual(idResult.data.profiles[0].profile_code, "KOLI 001");

  await userService.getDashboardProfiles(5, { search: "Asha" }, 1);
  const nameQuery = captured[captured.length - 1];
  assert.match(nameQuery.sql, /u\.first_name ILIKE \$3/);
  assert.strictEqual(nameQuery.params[2], "%Asha%");
  assert.match(nameQuery.sql, /ORDER BY u\.first_name, u\.last_name, u\.id/);
  assert.doesNotMatch(nameQuery.sql, /FROM interests i/);
  assert.doesNotMatch(nameQuery.sql, /FROM profile_views pv/);

  const shortQueryResult = await userService.getDashboardProfiles(5, { search: "a" }, 1);
  const shortQuery = captured[captured.length - 1];
  assert.match(shortQuery.sql, /AND 1 = 0/);
  assert.strictEqual(shortQueryResult.data.profiles.length, 0);

  pairRequests = [{ id: 8, from_user: 5, to_user: profileRow.id, status: "accepted" }];
  const dashboardResult = await userService.getDashboardProfiles(5, {}, 1);
  const defaultQuery = captured[captured.length - 1];
  assert.match(defaultQuery.sql, /i\.from_user = \$3/);
  assert.match(defaultQuery.sql, /i\.status = 'pending'/);
  assert.match(defaultQuery.sql, /i\.status = 'rejected' AND i\.created_at >= NOW\(\) - INTERVAL '7 days'/);
  assert.doesNotMatch(defaultQuery.sql, /i\.status != 'rejected'/);
  assert.match(defaultQuery.sql, /accepted_interest\.status = 'accepted'/);
  assert.match(defaultQuery.sql, /LIMIT \$4 OFFSET \$5/);
  assert.deepStrictEqual(
    defaultQuery.params,
    ["Female", 5, 5, 11, 0],
    "Dashboard SQL parameters should be contiguous and match the placeholders"
  );
  assert.strictEqual(dashboardResult.data.profiles[0].relationship_status, "accepted");
  assert.strictEqual(dashboardResult.data.profiles[0].can_send_request, false);
  assert.strictEqual(suggestionNotifications.length, 1, "Normal first-page suggestions should trigger a push");
  assert.strictEqual(suggestionNotifications[0].userId, 5);
  assert.strictEqual(suggestionNotifications[0].profiles[0].id, profileRow.id);

  await userService.getDashboardProfiles(5, {}, 2);
  assert.strictEqual(suggestionNotifications.length, 1, "Later pages should not trigger another push");

  console.log("Dashboard profile search tests passed");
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
    profileSuggestionNotificationService.notifyForNewProfile = originals.notifyForNewProfile;
  });
