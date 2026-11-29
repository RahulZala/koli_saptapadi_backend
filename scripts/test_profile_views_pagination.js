const assert = require("assert");
const pool = require("../src/config/database");
const blockRepository = require("../src/repositories/block.repository");
const privacyRepository = require("../src/repositories/privacy.repository");
const profileViewsRepository = require("../src/repositories/profile-views.repository");

const originals = {
  query: pool.query,
  execute: pool.execute,
  ensureBlockTable: blockRepository.ensureTable,
  ensurePrivacyColumns: privacyRepository.ensureColumns
};

const queryCalls = [];
pool.query = async () => ({ rows: [] });
blockRepository.ensureTable = async () => {};
privacyRepository.ensureColumns = async () => {};
pool.execute = async (sql, params) => {
  if (sql.includes("COUNT(DISTINCT pv.user_id)")) {
    return [[{ total_views: "21" }], null];
  }
  if (sql.includes("SELECT DISTINCT ON (pv.user_id)")) {
    queryCalls.push(params);
    const [userId, limit, offset] = params;
    const count = Math.max(0, Math.min(limit, 21 - offset));
    return [
      Array.from({ length: count }, (_, index) => ({ user_id: offset + index + 1 })),
      null
    ];
  }
  throw new Error(`Unexpected profile views query: ${sql}`);
};

async function run() {
  const firstPage = await profileViewsRepository.getViewersList(7);
  assert.strictEqual(firstPage.limit, 10, "Default page size should be 10");
  assert.strictEqual(firstPage.page, 1);
  assert.strictEqual(firstPage.viewers.length, 10);
  assert.strictEqual(firstPage.has_more, true);

  const secondPage = await profileViewsRepository.getViewersList(7, 2);
  assert.deepStrictEqual(queryCalls[1], [7, 10, 10], "Page 2 should offset the first 10 viewers");
  assert.strictEqual(secondPage.viewers.length, 10);
  assert.strictEqual(secondPage.has_more, true);

  const thirdPage = await profileViewsRepository.getViewersList(7, 3);
  assert.deepStrictEqual(queryCalls[2], [7, 10, 20], "Page 3 should start after 20 viewers");
  assert.strictEqual(thirdPage.viewers.length, 1);
  assert.strictEqual(thirdPage.has_more, false);

  console.log("Profile views pagination tests passed");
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
  });
