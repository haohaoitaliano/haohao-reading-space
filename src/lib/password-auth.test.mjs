import assert from "node:assert/strict";
import test from "node:test";
import {
  validateLoginFields,
  validateNewPasswordFields,
  validatePasswordResetEmail,
  validateRegistrationFields,
} from "./password-auth.ts";

test("login requires an email and password", () => {
  assert.equal(validateLoginFields("", "secret12"), "请输入你的邮箱");
  assert.equal(validateLoginFields("reader@example.com", ""), "请输入密码");
  assert.equal(validateLoginFields("reader@example.com", "secret12"), null);
});

test("password reset requires a valid registration email", () => {
  assert.equal(validatePasswordResetEmail(""), "请输入你的注册邮箱");
  assert.equal(validatePasswordResetEmail("not-an-email"), "请输入正确的邮箱地址");
  assert.equal(validatePasswordResetEmail(" reader@example.com "), null);
});

test("new password requires six characters and matching confirmation", () => {
  assert.equal(validateNewPasswordFields("12345", "12345"), "新密码至少需要 6 个字符");
  assert.equal(validateNewPasswordFields("secret12", "different"), "两次输入的新密码不一致");
  assert.equal(validateNewPasswordFields("secret12", "secret12"), null);
});

test("registration requires a name and a password of at least six characters", () => {
  assert.equal(
    validateRegistrationFields("", "reader@example.com", "secret12", "secret12", "LETTURA01"),
    "请输入你的昵称",
  );
  assert.equal(
    validateRegistrationFields("好好", "reader@example.com", "12345", "12345", "LETTURA01"),
    "密码至少需要 6 个字符",
  );
});

test("registration requires matching passwords", () => {
  assert.equal(
    validateRegistrationFields("好好", "reader@example.com", "secret12", "different", "LETTURA01"),
    "两次输入的密码不一致",
  );
  assert.equal(
    validateRegistrationFields("好好", "reader@example.com", "secret12", "secret12", "LETTURA01"),
    null,
  );
});

test("registration requires a camp invitation code without validating a hard-coded value", () => {
  assert.equal(
    validateRegistrationFields("好好", "reader@example.com", "secret12", "secret12", ""),
    "请输入训练营邀请码",
  );
  assert.equal(
    validateRegistrationFields("好好", "reader@example.com", "secret12", "secret12", "ANY-DATABASE-CODE"),
    null,
  );
});
