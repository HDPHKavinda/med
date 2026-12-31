import { NextResponse } from "next/server";
import { COOKIE, cookieOptions, makeToken, passwordOk, sameOrigin } from "@/lib/auth";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return new NextResponse("Forbidden", { status: 403 });
  const form = await req.formData();
  const pw = String(form.get("password") ?? "");
  const url = new URL("/", req.url);
  if (!process.env.APP_PASSWORD) {
    url.pathname = "/login";
    url.searchParams.set("e", "setup");
    return NextResponse.redirect(url, 303);
  }
  if (!passwordOk(pw)) {
    await new Promise((r) => setTimeout(r, 800)); // slows guessing
    url.pathname = "/login";
    url.searchParams.set("e", "1");
    return NextResponse.redirect(url, 303);
  }
  const res = NextResponse.redirect(url, 303);
  res.cookies.set(COOKIE, makeToken(), cookieOptions);
  return res;
}
