import test from "node:test";
import { execFileSync } from "node:child_process";

test("a story card is drawn from one saved moment of the story, never mid-reply", () => {
  execFileSync(process.execPath, ["--import", "tsx", "tests/client/share-card.ts"], { encoding: "utf8" });
});
