import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", background: "#00a86b", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: 110, height: 52, borderRadius: 26, background: "#fff", display: "flex", transform: "rotate(-35deg)", overflow: "hidden" }}>
          <div style={{ width: 55, height: 52, background: "#ffd6e0" }} />
        </div>
      </div>
    ),
    size,
  );
}
