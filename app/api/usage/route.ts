import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { costFor } from "@/lib/pricing";
import { getUserId } from "@/lib/user";

export const runtime = "nodejs";

const PAGE = 1000;

export async function GET() {
  const userId = await getUserId();
  const admin = db();

  // Join dm_messages → dm_campaigns to filter to this visitor.
  const { data: campaigns } = await admin
    .from("dm_campaigns")
    .select("id")
    .eq("user_id", userId);
  const ids = (campaigns ?? []).map((c) => c.id);
  if (ids.length === 0) {
    return NextResponse.json({
      turns: 0,
      tokens: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
      },
      estimatedCostUsd: 0,
    });
  }

  // The API returns at most 1000 rows a request, so ask until a page comes back short.
  const turnsPage = (from: number) =>
    admin
      .from("dm_messages")
      .select(
        "input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens",
      )
      .in("campaign_id", ids)
      .eq("role", "assistant")
      .order("id")
      .range(from, from + PAGE - 1);
  const rows: NonNullable<Awaited<ReturnType<typeof turnsPage>>["data"]> = [];
  for (let last = PAGE; last === PAGE; ) {
    const { data, error } = await turnsPage(rows.length);
    if (error) {
      console.error("Couldn't load usage.", error.message);
      return NextResponse.json({ error: "Couldn't load usage." }, { status: 500 });
    }
    rows.push(...data);
    last = data.length;
  }

  const totals = rows.reduce(
    (acc, r) => ({
      input_tokens: acc.input_tokens + (r.input_tokens ?? 0),
      output_tokens: acc.output_tokens + (r.output_tokens ?? 0),
      cache_read_tokens: acc.cache_read_tokens + (r.cache_read_tokens ?? 0),
      cache_creation_tokens:
        acc.cache_creation_tokens + (r.cache_creation_tokens ?? 0),
    }),
    {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
    },
  );

  return NextResponse.json({
    turns: rows.filter((r) => (r.output_tokens ?? 0) > 0).length,
    tokens: totals,
    estimatedCostUsd: costFor(totals),
  });
}
