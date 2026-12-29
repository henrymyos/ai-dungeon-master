import type { DmCharacter, DmMessageRow, DmWorld } from "@/lib/db";
import { PICTURE_HOST } from "@/lib/pictures";
import { stripMarkdown } from "@/lib/speech";

export type StoryCard = {
  title: string;
  hero: string;
  facts: string;
  quests: string[];
  moment: string;
  scene: string | null;
  portrait: string | null;
};

// Only pictures we store: Pollinations may refuse, and one refusal would hold up the card.
const stored = (url: string | null | undefined) => (url && !url.startsWith(PICTURE_HOST) ? url : null);
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the card says about a story: read from saved data, no AI call. */
export function storyCard(
  title: string,
  rows: Pick<DmMessageRow, "role" | "content" | "scene">[],
  character: Pick<DmCharacter, "name" | "class" | "portrait_url">,
  world: Pick<DmWorld, "day_count" | "quests">,
): StoryCard {
  const told = rows.filter((r) => r.role === "assistant"); // a player's row keeps an undo note in `scene`
  const newest = [...world.quests].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const done = newest.filter((q) => q.status === "completed");
  const open = newest.filter((q) => q.status === "active");
  return {
    title,
    hero: `${character.name} the ${character.class}`,
    facts: [
      count(rows.length - told.length, "turn"),
      `Day ${world.day_count}`,
      ...(done.length ? [`${count(done.length, "quest")} finished`] : []),
    ].join("  ·  "),
    quests: [...done.map((q) => `✓ ${q.name}`), ...open.map((q) => `Still open: ${q.name}`)].slice(0, 3),
    moment: (told.at(-1)?.content ?? "").split(/\n+/).map((l) => stripMarkdown(l).trim()).find(Boolean) ?? "",
    scene: stored(told.findLast((r) => stored(r.scene?.image_url))?.scene?.image_url),
    portrait: stored(character.portrait_url),
  };
}

/** `text` in at most `max` lines that `fits`, the last one cut with "…". */
export function wrapLines(text: string, fits: (line: string) => boolean, max: number): string[] {
  const cut = (line: string) => {
    let s = line;
    while (s && !fits(`${s}…`)) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
  };
  const lines: string[] = [];
  let rest = text.split(/\s+/).filter(Boolean);
  while (rest.length && lines.length < max) {
    let n = 1;
    while (n < rest.length && fits(rest.slice(0, n + 1).join(" "))) n++;
    const line = rest.slice(0, n).join(" ");
    rest = rest.slice(n);
    if (lines.length === max - 1 && rest.length) lines.push(cut(`${line} ${rest[0]}`));
    else lines.push(fits(line) ? line : cut(line)); // one word wider than the card
  }
  return lines;
}

/** The picture, or null when it doesn't come: the card is drawn without it. */
function loadPicture(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  const img = new Image();
  img.crossOrigin = "anonymous"; // or the canvas can't be saved
  return new Promise((resolve) => {
    setTimeout(() => resolve(null), 8000);
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const W = 1080;
const H = 1350; // 4:5, the tallest picture a feed shows whole
const PAD = 72;

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

export async function drawStoryCard(card: StoryCard): Promise<Blob> {
  const [scene, portrait] = await Promise.all([loadPicture(card.scene), loadPicture(card.portrait)]);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const css = getComputedStyle(document.body);
  const accent = css.getPropertyValue("--accent");
  const muted = css.getPropertyValue("--muted");
  const ink = css.getPropertyValue("--foreground");

  ctx.fillStyle = "#100c08";
  ctx.fillRect(0, 0, W, H);
  const top = 640;
  if (scene) cover(ctx, scene, 0, 0, W, top);
  else {
    const glow = ctx.createRadialGradient(W / 2, 260, 40, W / 2, 260, 620);
    glow.addColorStop(0, "#3a2407");
    glow.addColorStop(1, "#100c08");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, top + 240);
  }
  const fade = ctx.createLinearGradient(0, top - 320, 0, top);
  fade.addColorStop(0, "rgba(16,12,8,0)");
  fade.addColorStop(1, "#100c08");
  if (scene) {
    ctx.fillStyle = fade;
    ctx.fillRect(0, top - 320, W, 321);
  }

  if (portrait) {
    const box = [PAD, 368, 240, 300] as const;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(...box, 24);
    ctx.clip();
    cover(ctx, portrait, ...box);
    ctx.restore();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.roundRect(...box, 24);
    ctx.stroke();
  }

  let y = 700;
  const write = (text: string, size: number, color: string, max: number, weight = 400, x = PAD) => {
    ctx.font = `${weight} ${size}px ${css.fontFamily}`;
    ctx.fillStyle = color;
    for (const line of wrapLines(text, (l) => ctx.measureText(l).width <= W - PAD - x, max)) {
      y += size * 1.25;
      ctx.fillText(line, x, y);
    }
  };
  if (portrait) {
    y = 590;
    write(card.hero, 40, ink, 1, 600, PAD + 272);
    y = 700;
    write(card.title, 68, ink, 2, 700);
  } else {
    write(card.title, 68, ink, 2, 700);
    y += 8;
    write(card.hero, 40, ink, 1, 600);
  }
  y += 14;
  write(card.facts, 34, accent, 1, 600);
  y += 18;
  for (const q of card.quests) write(q, 32, muted, 1);
  y += 22;
  // As many lines as fit above the footer.
  write(card.moment, 34, ink, Math.min(4, Math.floor((H - 130 - y) / (34 * 1.25))));

  ctx.font = `600 28px ${css.fontFamily}`;
  ctx.fillStyle = muted;
  ctx.fillText("AI Dungeon Master", PAD, H - 60);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The card couldn't be drawn."))), "image/png"),
  );
}

/** Opens a phone's share sheet, where a picture can go to Photos or a friend. False: download it instead. */
export async function sharePicture(file: File): Promise<boolean> {
  if (!matchMedia("(pointer: coarse)").matches || !navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    // Closing the sheet is an answer. Anything else (the tap too long ago after slow pictures) isn't.
    return e instanceof Error && e.name === "AbortError";
  }
}
