import { ImageResponse } from "next/og";

export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", background: "#00a86b", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: 300, height: 140, borderRadius: 70, background: "#fff", display: "flex", transform: "rotate(-35deg)", overflow: "hidden" }}>
          <div style={{ width: 150, height: 140, background: "#ffd6e0" }} />
        </div>
      </div>
    ),
    size,
  );
}
