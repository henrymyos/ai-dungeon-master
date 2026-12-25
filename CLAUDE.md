@AGENTS.md

## Threat model

- **Who can reach it:** anyone; it's a public demo with no sign-in. The httpOnly `visitor_id` cookie is the only key to a player's adventures, so never log it, return it or put it in a URL.
- **Protect first:** Anthropic credits. Every route that starts a model call needs `checkVisitorRate` (visitor and IP) and capped input.
- **Protect next:** one player's stories from another. The service-role client bypasses RLS, so every campaign route must filter by `user_id` from `getUserId()`; tables keep RLS on with no policies. A share token gives read-only access to one story until it's revoked, and the page must not expose the owner's id.
- **Untrusted input:** player text, model output and tool arguments. Players may steer their own story; a tool call must only ever write to the campaign being played. Render story text through `MarkdownAnswer`, never as raw HTML.
- **Accepted, don't flag:** per-instance (approximate) rate limits, players cheating in their own story, scene and portrait images at public URLs, and losing stories when cookies are cleared.
