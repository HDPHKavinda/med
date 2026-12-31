import { redirect } from "next/navigation";
import { isLoggedIn } from "@/lib/auth";
import CheckPanel from "./panel";

export const dynamic = "force-dynamic";

export default async function Check() {
  if (!(await isLoggedIn())) redirect("/login");
  return <CheckPanel deviceTz={process.env.DEVICE_TIME_ZONE || "Asia/Colombo"} testPin={!!process.env.TEST_PIN} />;
}
