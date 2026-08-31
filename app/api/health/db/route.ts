import { prisma } from "@/src/lib/db/client";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;

    return Response.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown database error";

    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
