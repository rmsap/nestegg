import { NextResponse, type NextRequest } from "next/server";
import { pathHeader } from "./lib/auth";

// Tells currentUser which page was asked for. It does no checking of its own.
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(pathHeader, request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/((?!_next/).*)" };
