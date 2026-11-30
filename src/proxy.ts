import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken } from "@/lib/session-token";
import { COOKIE_NAME } from "@/lib/constants";

export async function proxy(request: NextRequest) {
  const token = request.cookies.get(COOKIE_NAME)?.value;
  const pathname = request.nextUrl.pathname;

  const user = token ? await verifySessionToken(token) : null;

  if (pathname === "/") {
    return NextResponse.redirect(
      new URL(user ? "/lobby" : "/login", request.url)
    );
  }

  if (pathname === "/login") {
    if (user) {
      return NextResponse.redirect(new URL("/lobby", request.url));
    }
    return NextResponse.next();
  }

  if (!user) {
    const response = NextResponse.redirect(new URL("/login", request.url));
    if (token) {
      response.cookies.set(COOKIE_NAME, "", { maxAge: 0, path: "/" });
    }
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/lobby/:path*", "/play/:path*", "/curhat/:path*", "/login"],
};
