import { NextResponse, type NextRequest } from "next/server";
import { buildOnboardingRedirect } from "@/app/_lib/auth/redirects";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { prisma } from "@/app/_lib/prisma";
import {
  applyResponseCookies,
  createRouteHandlerSupabaseClient,
} from "@/app/_lib/supabase/route-handler";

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
    .createSignedUrl(document.storagePath, 60);

  if (error || !data?.signedUrl) {
    const fallbackUrl = new URL(
      `/documents/${documentId}?notice=file-unavailable`,
      request.url,
    );

    return applyResponseCookies(response, NextResponse.redirect(fallbackUrl));
  }

  return applyResponseCookies(response, NextResponse.redirect(data.signedUrl));
}
