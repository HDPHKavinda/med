import { redirect } from "next/navigation";
import { isLoggedIn } from "@/lib/auth";
import Dashboard from "./dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!(await isLoggedIn())) redirect("/login");
  const poll = Math.max(10, Number(process.env.POLL_SECONDS) || 20);
  return <Dashboard pollSeconds={poll} deviceTz={process.env.DEVICE_TIME_ZONE || "Asia/Colombo"} />;
}
