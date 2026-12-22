import { test } from "node:test";
import assert from "node:assert/strict";
import { executeTool, pickEnemy } from "../lib/tools";
import { loadDmContext } from "../lib/summarize";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";

/** Runs one tool with every database call answered by `reply`; returns the methods used. */
async function run(t: { mock: typeof import("node:test").mock }, name: string, input: object, reply: (method: string) => Response) {
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    return reply(init?.method ?? "GET");
  });
  const result = await executeTool(name, input, "11111111-1111-4111-8111-111111111111").catch((e: Error) => e);
  return { methods, result };
}
const failed = () => Response.json({ message: "nope", code: "XX000", details: null, hint: null }, { status: 400 });

for (const tool of ["add_item", "remove_item"]) {
  test(`${tool}: a failed inventory read never overwrites the inventory`, async (t) => {
    const { methods, result } = await run(t, tool, { item: "Rope" }, failed);
    assert.ok(result instanceof Error);
    assert.ok(!methods.includes("PATCH"), methods.join());
  });
}

test("removing an item the player doesn't hold tells the DM what they do hold", async (t) => {
  const pack = () => Response.json({ inventory: [{ item: "Pine torch", quantity: 2 }] });
  const { methods, result } = await run(t, "remove_item", { item: "Torch" }, pack);
  assert.match((result as Error).message, /no "Torch".*Pine torch/);
  assert.ok(!methods.includes("PATCH"), methods.join());
});

test("a failed write is an error, not a reported success", async (t) => {
  const { result } = await run(t, "update_hp", { delta: -3, reason: "slash" }, (m) =>
    m === "GET" ? Response.json({ hp: 10, max_hp: 10 }) : failed(),
  );
  assert.ok(result instanceof Error);
});

test("pickEnemy prefers the exact name, then a substring, and skips the fallen", () => {
  const foes = [
    { name: "Goblin Archer", is_active: true },
    { name: "Goblin", is_active: true },
    { name: "Wolf", is_active: false },
  ];
  assert.equal(pickEnemy(foes, "goblin")?.name, "Goblin");
  assert.equal(pickEnemy(foes, "archer")?.name, "Goblin Archer");
  assert.equal(pickEnemy(foes, "the Goblin Archer")?.name, "Goblin Archer");
  assert.equal(pickEnemy(foes, "Wolf"), undefined);
  assert.equal(pickEnemy(null, "Wolf"), undefined);
});

test("a failed history read is an error, not an empty story", async (t) => {
  t.mock.method(globalThis, "fetch", async () => failed());
  await assert.rejects(loadDmContext("11111111-1111-4111-8111-111111111111", { summary: "Before…", cursor: 3 }));
});
