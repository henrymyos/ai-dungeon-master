import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { db, type DmScene } from "@/lib/db";
import { GamesBar } from "@/components/games-home";
import { MarkdownAnswer } from "@/components/markdown-answer";
import { SceneCard } from "@/components/scene-card";
import { storeMissedScenes } from "@/lib/imagegen";
import { isShareToken } from "@/lib/share-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// cache(): the page and its metadata share one read per request.
const loadShared = cache(async (token: string) => {
  if (!isShareToken(token)) return null;
  const { data } = await db()
    .from("dm_campaigns")
    .select("id, title, summary")
    .eq("share_token", token)
    .maybeSingle()
    .throwOnError(); // An outage is an error page with Try again, not "no such link".
  return data;
});

// Share links are unlisted (the token is the only key), so keep them out of
// search results; the link preview and the tab carry the story's own name.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const campaign = await loadShared((await params).token);
  const title = campaign?.title ?? "Shared adventure";
  const description = "An adventure played with AI Dungeon Master. Read it, then start your own.";
  return {
    title,
    description,
    robots: { index: false, follow: true },
    openGraph: { title, description, type: "article", images: "/opengraph-image" },
  };
}

export default async function SharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const campaign = await loadShared((await params).token);
  if (!campaign) return notFound();
  const admin = db();

  const [{ data: newest }, { data: character }] = await Promise.all([
    admin
      .from("dm_messages")
      .select("id, role, content, scene")
      .eq("campaign_id", campaign.id)
      // Newest first, as in the app: the API returns at most 1000 rows, and a
      // very long story should lose its oldest turns, not its ending.
      .order("id", { ascending: false })
      .throwOnError(), // An outage is an error page, not an empty story.
    admin
      .from("dm_characters")
      .select("name, class")
      .eq("campaign_id", campaign.id)
      .single(),
  ]);
  const messages = (newest ?? []).reverse();
  storeMissedScenes(campaign.id, messages);

  return (
    <main className="min-h-dvh">
      <GamesBar>
        <Link
          href="/"
          className="tap-hit shrink-0 text-xs text-[var(--muted)] hover:text-[var(--accent)] transition-colors"
        >
          Start your own →
        </Link>
      </GamesBar>
      <header className="px-6 py-5 border-b border-[var(--border)]">
        <p className="text-xs uppercase tracking-wider text-[var(--muted)]">
          Shared adventure
        </p>
        <h1 className="text-base font-semibold tracking-tight">
          {campaign.title}
        </h1>
        {character?.name && (
          <p className="text-xs text-[var(--muted)] mt-0.5">
            with {character.name} the {character.class}
          </p>
        )}
      </header>

      <div className="max-w-3xl mx-auto px-4 md:px-6 py-8 space-y-6">
        {/* The recap covers turns that are all printed below, so it's a spoiler here. */}
        {campaign.summary && (
          <details className="rounded-2xl border border-[var(--border)] bg-[#1a1410]/30 px-5">
            <summary className="flex items-center min-h-(--tap) cursor-pointer text-xs text-[var(--muted)] hover:text-[var(--accent)]">
              Read the short version (gives away the story)
            </summary>
            <p className="pb-4 text-sm text-zinc-300 leading-relaxed italic">
              {campaign.summary}
            </p>
          </details>
        )}
        <ul className="space-y-5">
          {messages.map((m) =>
            m.role === "user" ? (
              <li key={m.id} className="flex justify-end">
                <div className="max-w-[80%] rounded-2xl rounded-br-md bg-gradient-to-br from-[var(--accent)]/20 to-amber-600/10 border border-[var(--accent)]/30 text-zinc-50 px-4 py-2.5 text-sm">
                  {m.content}
                </div>
              </li>
            ) : (
              <li key={m.id}>
                {m.scene && <SceneCard scene={m.scene as DmScene} />}
                <div className="relative rounded-2xl border border-[var(--border)] bg-[#1a1410]/40 px-5 py-4 overflow-hidden">
                  <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
                  <MarkdownAnswer text={m.content} />
                </div>
              </li>
            ),
          )}
        </ul>
        <div className="border-t border-[var(--border)] pt-6 pb-4 text-center">
          <p className="text-sm text-[var(--muted)]">That&apos;s the story so far.</p>
          <Link
            href="/"
            className="mt-3 inline-flex items-center min-h-(--tap) px-5 rounded-(--r-sm) border border-[var(--accent)]/50 text-sm text-[var(--accent)] hover:bg-[var(--accent)]/10 transition-colors"
          >
            Start your own adventure
          </Link>
        </div>
      </div>
    </main>
  );
}
