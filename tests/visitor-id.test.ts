import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { isVisitorId } from "../lib/visitor-id";

const ID = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
const req = (cookie?: string, path = "/") =>
  new NextRequest(`https://example.test${path}`, cookie ? { headers: { cookie } } : {});

test("isVisitorId accepts UUIDs only", () => {
  assert.equal(isVisitorId(ID), true);
  assert.equal(isVisitorId(ID.toUpperCase()), true);
  for (const bad of [undefined, "", "x", `${ID}x`, ID.replace(/-/g, ""), "00000000-0000-0000-0000-00000000000g"])
    assert.equal(isVisitorId(bad), false, String(bad));
});

test("proxy renews a valid cookie on page loads and leaves API calls alone", () => {
  const set = proxy(req(`visitor_id=${ID}`)).cookies.get("visitor_id");
  assert.equal(set?.value, ID);
  assert.equal(set?.maxAge, 60 * 60 * 24 * 365);
  assert.equal(proxy(req(`visitor_id=${ID}`, "/api/campaigns")).cookies.get("visitor_id"), undefined);
});

test("proxy sets a fresh id when the cookie is missing or malformed", () => {
  for (const r of [req(), req("visitor_id=not-a-uuid"), req("visitor_id=")]) {
    const set = proxy(r).cookies.get("visitor_id");
    assert.ok(set && isVisitorId(set.value), "new uuid cookie");
    assert.equal(set.httpOnly, true);
  }
});
