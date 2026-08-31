import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/src/lib/db/client";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { requireApiUser } from "@/src/server/guards/require-api-user";

export async function GET(
  request: NextRequest,
  props: {
    params: Promise<{ documentId: string }>;
  },
) {
  const { documentId } = await props.params;
  // `next` is the document the file belongs to, so signing in resumes where
  // the link was clicked rather than dumping the user on the dashboard.
  const auth = await requireApiUser(request, {
    mode: "redirect",
    next: `/documents/${documentId}`,
  });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser, response, supabase } = auth;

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
