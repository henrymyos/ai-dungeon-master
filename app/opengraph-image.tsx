import { ImageResponse } from "next/og";

// Link-preview card for chat apps and social sites; built once at build time.
export const alt = "AI Dungeon Master: a text adventure where Claude is the dungeon master";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Same flame as app/icon.svg, without the tile background.
const FLAME = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 3 16 21"><path d="M16 5c2.5 3 4 5.5 4 8.5a4 4 0 1 1-8 0c0-1.5.5-2.5 1.5-3.5C12 11.5 11 13.5 11 16a5 5 0 1 0 10 0c0-4-2-7.5-5-11z" fill="rgba(245,158,11,0.25)" stroke="#f59e0b" stroke-width="1.5" stroke-linejoin="round"/></svg>',
)}`;

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          gap: 64,
          padding: "0 96px",
          background: "radial-gradient(circle at 25% 50%, #2a1a05 0%, #0a0907 60%)",
          color: "#f5efe6",
        }}
      >
        <img src={FLAME} width={240} height={315} alt="" />
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 76, lineHeight: 1 }}>AI Dungeon Master</div>
          <div style={{ fontSize: 38, color: "#f59e0b", lineHeight: 1.3, maxWidth: 720 }}>
            Type what you do. Claude runs the world.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
