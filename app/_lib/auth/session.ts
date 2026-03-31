import { cache } from "react";
import { redirect } from "next/navigation";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";

export const getOptionalUser = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user;
});

export const getCurrentUserState = cache(async () => {
  const authUser = await getOptionalUser();

  if (!authUser) {
    return null;
  }

  const appUser = await getAppUserByAuthId(authUser.id);

  return {
    authUser,
    appUser,
  };
});

export const requireUser = cache(async () => {
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  return currentUser.authUser;
});

export const requireAppUser = cache(async () => {
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  return currentUser.appUser;
});

export const requireOnboardedAppUser = cache(async () => {
  const appUser = await requireAppUser();

  if (!appUser.onboardingCompleted) {
    redirect("/onboarding");
  }

  return appUser;
});
