const assert = require("assert");
const pool = require("../src/config/database");
const userRepository = require("../src/repositories/user.repository");
const authService = require("../src/services/auth.service");
const env = require("../src/config/env");

const originalExecute = pool.execute;
const originalRepositoryMethods = {
  findLatestOTP: userRepository.findLatestOTP,
  markOTPUsed: userRepository.markOTPUsed,
  findByPhone: userRepository.findByPhone,
  updateTokenAndVerify: userRepository.updateTokenAndVerify
};
const originalMasterOtp = env.MASTER_OTP;

async function run() {
  const queries = [];
  pool.execute = async (query, params) => {
    queries.push({ query, params });
    return [[], null];
  };

  await userRepository.createOTP("+919999999999", "123456", 5);
  assert.match(queries[0].query, /CURRENT_TIMESTAMP\s*\+\s*make_interval/);
  assert.deepStrictEqual(queries[0].params, ["+919999999999", "123456", 5]);

  queries.length = 0;
  await userRepository.findLatestOTP("+919999999999", "123456");
  assert.match(queries[0].query, /expires_at\s*>\s*CURRENT_TIMESTAMP\s+AS\s+is_valid/);

  env.MASTER_OTP = "";
  let markUsedCalled = false;
  userRepository.findLatestOTP = async () => ({ id: 1, is_valid: false });
  userRepository.markOTPUsed = async () => {
    markUsedCalled = true;
  };
  userRepository.findByPhone = async () => {
    throw new Error("Expired OTP must not look up or create a user");
  };
  userRepository.updateTokenAndVerify = async () => {
    throw new Error("Expired OTP must not issue an API token");
  };

  const result = await authService.verifyOTP("+919999999999", "123456");
  assert.strictEqual(result.success, 0);
  assert.strictEqual(result.message, "OTP expired");
  assert.strictEqual(markUsedCalled, false);
}

run().then(() => {
  console.log("OTP expiry timezone tests passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  pool.execute = originalExecute;
  Object.assign(userRepository, originalRepositoryMethods);
  env.MASTER_OTP = originalMasterOtp;
});
