import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import {
  defaultAppRedirectPath,
  getPostAuthRedirect,
  resolveAppNextPath,
  resolveSignedOutPath,
} from "@/src/server/auth/redirects";
import {
  getStartPagePath,
  normalizeStartPage,
  START_PAGE_OPTIONS,
} from "@/src/features/settings/domain/defaults";
import { suggestForMissingPath } from "@/src/ui/app/not-found-suggestion";
import { getScoreTone } from "@/src/features/quizzes/domain/library";
import {
  toggleKnobClasses,
  toggleTrackClasses,
} from "@/src/features/settings/ui/settings-control-styles";

describe("old section addresses", () => {
  it("redirect permanently to the new ones", async () => {
    const redirects = await nextConfig.redirects!();
    const bySource = new Map(redirects.map((rule) => [rule.source, rule]));

    expect(bySource.get("/dashboard")).toMatchObject({ destination: "/home", permanent: true });
    expect(bySource.get("/documents")).toMatchObject({ destination: "/library", permanent: true });
    expect(bySource.get("/flashcards")).toMatchObject({ destination: "/study", permanent: true });
    expect(bySource.get("/quizzes")).toMatchObject({ destination: "/study", permanent: true });
  });

  it("leave a deck, quiz or attempt opened by ?set= on its own page", async () => {
    const redirects = await nextConfig.redirects!();

    for (const source of ["/flashcards", "/quizzes"]) {
      const rule = redirects.find((candidate) => candidate.source === source);
      expect(rule?.missing).toEqual([{ type: "query", key: "set" }]);
    }
  });

  it("only move the index pages, so document, review and weak-spot pages keep their paths", async () => {
    const redirects = await nextConfig.redirects!();

    // Exact sources only: no `:path*`, which would also catch /documents/[id].
    expect(redirects.every((rule) => !rule.source.includes(":"))).toBe(true);
  });
});

describe("where sign-in and sign-out land", () => {
  it("defaults to Home", () => {
    expect(defaultAppRedirectPath).toBe("/home");
    expect(getPostAuthRedirect({ onboardingCompleted: true })).toBe("/home");
  });

  it("accepts the new section paths as next= destinations", () => {
    expect(resolveAppNextPath("/library?collection=c-1")).toBe("/library?collection=c-1");
    expect(resolveAppNextPath("/study")).toBe("/study");
    expect(resolveAppNextPath("/home")).toBe("/home");
  });

  it("still accepts a next= minted before the rename, which its redirect then forwards", () => {
    expect(resolveAppNextPath("/quizzes?set=q-1&attempt=a-1")).toBe("/quizzes?set=q-1&attempt=a-1");
    expect(resolveAppNextPath("/dashboard")).toBe("/dashboard");
  });

  it("keeps a signed-out visitor on the new section they were reading", () => {
    expect(resolveSignedOutPath("/library")).toBe("/library");
    expect(resolveSignedOutPath("/study")).toBe("/study");
    // A document still needs an owner to render.
    expect(resolveSignedOutPath("/documents/doc-1")).toBe("/home");
  });

  it("does not treat /study as a prefix of /study-partner or vice versa", () => {
    expect(resolveAppNextPath("/studying")).toBe("/home");
    expect(resolveAppNextPath("/study-partner?session=s-1")).toBe("/study-partner?session=s-1");
  });
});

describe("the Start page preference", () => {
  it("keeps the stored values and maps them to the new sections", () => {
    expect(START_PAGE_OPTIONS.map((option) => option.value)).toEqual([
      "dashboard",
      "documents",
      "study-partner",
    ]);
    expect(getStartPagePath("dashboard")).toBe("/home");
    expect(getStartPagePath("documents")).toBe("/library");
    expect(getStartPagePath("study-partner")).toBe("/study-partner");
    expect(normalizeStartPage("documents")).toBe("documents");
  });

  it("labels them Home, Library and Chat", () => {
    expect(START_PAGE_OPTIONS.map((option) => option.label)).toEqual(["Home", "Library", "Chat"]);
  });

  it("only ever lands on a valid app path", () => {
    for (const option of START_PAGE_OPTIONS) {
      const path = getStartPagePath(option.value);
      expect(getPostAuthRedirect({ onboardingCompleted: true, fallback: path })).toBe(path);
    }
  });
});

describe("the 404 suggestion", () => {
  it.each([
    ["/quizzes-deck", "/study"],
    ["/flashcard", "/study"],
    ["/my-decks/42", "/study"],
    ["/doc/abc", "/library"],
    ["/docs", "/library"],
    ["/dash", "/home"],
    ["/dashbord", "/home"],
    ["/research-projects", "/research"],
    ["/chats/old", "/study-partner"],
    ["/account", "/settings"],
  ])("suggests %s -> %s", (path, href) => {
    expect(suggestForMissingPath(path).href).toBe(href);
  });

  it("falls back to Home for an address it cannot place", () => {
    expect(suggestForMissingPath("/zzz")).toMatchObject({ href: "/home", label: "Home" });
  });

  it("reads escaped paths, and survives a malformed escape", () => {
    expect(suggestForMissingPath("/my%20quiz").href).toBe("/study");
    expect(suggestForMissingPath("/%E0%A4%A").href).toBe("/home");
  });
});

describe("amber is for warnings only", () => {
  it("leaves the middle quiz score band uncoloured", () => {
    expect(getScoreTone(85)).toBe("success");
    expect(getScoreTone(70)).toBe("neutral");
    expect(getScoreTone(40)).toBe("error");
  });
});

describe("the settings switch", () => {
  it("gives the off track the border-strong colour and a knob that stands out from it", () => {
    const off = toggleTrackClasses(false);
    expect(off).toContain("bg-border-strong");
    expect(off).not.toContain("bg-background");
    expect(toggleKnobClasses).toContain("bg-faint");
  });

  it("fills the track and inverts the knob when on", () => {
    expect(toggleTrackClasses(true)).toContain("bg-primary");
    expect(toggleKnobClasses).toContain("group-aria-checked/toggle:bg-on-primary");
  });
});
