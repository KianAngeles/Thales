import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/src/lib/config/public-env";

export function createRouteHandlerSupabaseClient(
  request: NextRequest,
  response: NextResponse,
) {
  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });
}

export function applyResponseCookies<T extends Response>(
  source: Response,
  target: T,
): T {
  const cookieHeaders = (
    source.headers as Headers & {
      getSetCookie?: () => string[];
    }
  ).getSetCookie?.();

  if (cookieHeaders?.length) {
    cookieHeaders.forEach((cookie) => {
      target.headers.append("set-cookie", cookie);
    });

    return target;
  }

  const fallbackHeader = source.headers.get("set-cookie");

  if (fallbackHeader) {
    target.headers.set("set-cookie", fallbackHeader);
  }

  return target;
}
