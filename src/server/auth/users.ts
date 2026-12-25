import "server-only";

import type { AgreementFields } from "@/src/features/legal/domain/agreement";
import { prisma } from "@/src/lib/db/client";

export type AuthProvider = "credentials" | "google";

type SyncAppUserInput = {
  authUserId: string;
  email: string;
  provider: AuthProvider;
};

export type SyncAppUserResult =
  | {
      status: "ok";
      user: AgreementFields & {
        id: string;
        email: string;
      };
    }
  | {
      status: "link-conflict";
    };

export async function syncAppUserFromAuth({
  authUserId,
  email,
  provider,
}: SyncAppUserInput): Promise<SyncAppUserResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const onboardingCompletedByDefault = getDefaultOnboardingState(provider);

  const existingByAuthId = await prisma.user.findUnique({
    where: { authUserId },
    select: {
      id: true,
      email: true,
      onboardingCompleted: true,
      agreedVersion: true,
    },
  });

  if (existingByAuthId) {
    if (existingByAuthId.email !== normalizedEmail) {
      const updated = await prisma.user.update({
        where: { authUserId },
        data: { email: normalizedEmail },
        select: {
          id: true,
          email: true,
          onboardingCompleted: true,
          agreedVersion: true,
        },
      });

      return { status: "ok", user: updated };
    }

    return { status: "ok", user: existingByAuthId };
  }

  const existingByEmail = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      email: true,
      authUserId: true,
      onboardingCompleted: true,
      agreedVersion: true,
    },
  });

  if (existingByEmail) {
    if (existingByEmail.authUserId && existingByEmail.authUserId !== authUserId) {
      // TODO: If Google creates a distinct auth user for an email that already
      // belongs to another auth identity, add an explicit verified-account
      // linking flow here instead of silently reassigning ownership.
      return { status: "link-conflict" };
    }

    const updated = await prisma.user.update({
      where: { email: normalizedEmail },
      data: {
        authUserId,
      },
      select: {
        id: true,
        email: true,
        onboardingCompleted: true,
        agreedVersion: true,
      },
    });

    return { status: "ok", user: updated };
  }

  const created = await prisma.user.create({
    data: {
      authUserId,
      email: normalizedEmail,
      onboardingCompleted: onboardingCompletedByDefault,
      onboardingCompletedAt: onboardingCompletedByDefault ? new Date() : null,
    },
    select: {
      id: true,
      email: true,
      onboardingCompleted: true,
      agreedVersion: true,
    },
  });

  return { status: "ok", user: created };
}

export async function getAppUserByAuthId(authUserId: string) {
  return prisma.user.findUnique({
    where: { authUserId },
    select: {
      id: true,
      email: true,
      onboardingCompleted: true,
      onboardingCompletedAt: true,
      agreedVersion: true,
      timeZone: true,
      displayName: true,
    },
  });
}

export function getDefaultOnboardingState(provider: AuthProvider) {
  return provider === "google" ? false : true;
}
