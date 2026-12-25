import test from "node:test";
import { execFileSync } from "node:child_process";

test("an adventure left while a turn is taken back carries nothing into the next one", () => {
  execFileSync(process.execPath, ["--import", "tsx", "tests/client/switching.ts"], { encoding: "utf8" });
});
