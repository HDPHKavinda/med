import { redirect } from "next/navigation";
import { isLoggedIn } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  if (await isLoggedIn()) redirect("/");
  const { e } = await searchParams;
  return (
    <main className="login">
      <form method="post" action="/api/login" className="card">
        <h1 style={{ margin: "0 0 4px", fontSize: 22 }}>Pill Dispenser</h1>
        <p className="hint" style={{ margin: "0 0 10px" }}>Enter the password to see and control the dispenser.</p>
        <label htmlFor="pw" className="label">Password</label>
        <input id="pw" name="password" type="password" autoComplete="current-password" required autoFocus />
        {e === "1" && <p className="msg err" role="alert">That password is not right.</p>}
        {e === "setup" && <p className="msg err" role="alert">APP_PASSWORD is not set on the server yet.</p>}
        <button className="btn primary" type="submit">Open</button>
      </form>
    </main>
  );
}
