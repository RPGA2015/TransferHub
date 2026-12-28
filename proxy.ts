
import { NextRequest, NextResponse } from "next/server";

import {
  PRIVATE_ACCESS_COOKIE,
  isAccessSessionActive,
} from "./lib/private-access-session";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isPublicRoute =
    pathname === "/" ||
    pathname === "/access" ||
    pathname === "/unsubscribe" ||
    pathname === "/favicon.ico" ||
    pathname === "/api/access" ||
    pathname === "/api/waitlist" ||
    pathname === "/api/unsubscribe" ||
    /^\/(en|ht|fr|es)\/?$/.test(pathname) ||
    /^\/(en|ht|fr|es)\/waitlist\/?$/.test(pathname);

  if (isPublicRoute) {
    return NextResponse.next();
  }

const accessCookie =
  request.cookies.get(PRIVATE_ACCESS_COOKIE)?.value;

const hasValidAccess =
  await isAccessSessionActive(accessCookie);


  if (hasValidAccess) {
    return NextResponse.next();
  }

  const accessUrl = request.nextUrl.clone();

  accessUrl.pathname = "/access";
  accessUrl.search = "";

   const response = NextResponse.redirect(accessUrl);

  response.headers.set(
    "Cache-Control",
    "private, no-store, max-age=0, must-revalidate"
  );

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};