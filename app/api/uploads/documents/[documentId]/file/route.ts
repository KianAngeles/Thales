import { NextResponse, type NextRequest } from "next/server";
import { buildOnboardingRedirect } from "@/app/_lib/auth/redirects";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { prisma } from "@/src/lib/db/client";
import {
  applyResponseCookies,
  createRouteHandlerSupabaseClient,
} from "@/src/lib/supabase/route-handler";

export async function GET(
  request: NextRequest,
  props: {
    params: Promise<{ documentId: string }>;
  },
) {
  const { documentId } = await props.params;
  const response = NextResponse.next({
    request,
  });
  const supabase = createRouteHandlerSupabaseClient(request, response);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `/documents/${documentId}`);

    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  }

  const appUser = await getAppUserByAuthId(user.id);

  if (!appUser) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-link-review");

    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  }

  if (!appUser.onboardingCompleted) {
    const onboardingUrl = new URL(
      buildOnboardingRedirect(`/documents/${documentId}`),
      request.url,
    );

    return applyResponseCookies(response, NextResponse.redirect(onboardingUrl));
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      storageBucket: true,
      storagePath: true,
    },
  });

  if (!document?.storageBucket || !document.storagePath) {
    return NextResponse.json(
      {
        message: "Attached PDF not found.",
      },
      {
        status: 404,
      },
    );
  }

  const { data, error } = await supabase.storage
    .from(document.storageBucket)
    .createSignedUrl(document.storagePath, 600);

  if (error || !data?.signedUrl) {
    // The document page's inline viewer fetches this route from JS
    // (pdf.js's own network layer, sec-fetch-dest "empty") rather than
    // embedding it in an <iframe>. Redirecting on failure would hand that
    // fetch an HTML error page it would try and fail to parse as a PDF, so
    // any non-navigation request gets a small JSON error instead.
    if (request.headers.get("sec-fetch-dest") !== "document") {
      return NextResponse.json(
        {
          message: "This PDF is temporarily unavailable.",
        },
        {
          status: 502,
        },
      );
    }

    const fallbackUrl = new URL(
      `/documents/${documentId}?notice=file-unavailable`,
      request.url,
    );

    return applyResponseCookies(response, NextResponse.redirect(fallbackUrl));
  }

  return applyResponseCookies(response, NextResponse.redirect(data.signedUrl));
}
