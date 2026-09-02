import { describe, expect, it } from "vitest";
import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";

import {
  RESEARCH_FIELD_MAX_LENGTH,
  RESEARCH_TITLE_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import {
  archiveProjectSchema,
  createProjectSchema,
  renameProjectSchema,
} from "@/src/features/research/domain/schemas";

const validCreateInput = {
  title: "Teacher workload and burnout in senior high schools",
  field: "Education",
  paperType: ResearchPaperType.THESIS,
  level: ResearchLevel.UNDERGRADUATE,
  template: ResearchTemplate.IMRAD,
  citationStyle: CitationStyle.APA7,
};

describe("createProjectSchema", () => {
  it("accepts a filled-in create form", () => {
    const result = createProjectSchema.safeParse(validCreateInput);

    expect(result.success).toBe(true);
  });

  it("rejects an empty title", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      title: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a title that is only whitespace", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      title: "   ",
    });

    expect(result.success).toBe(false);
  });

  it("collapses surrounding and repeated whitespace in an accepted title", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      title: "  Teacher   workload  ",
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.title).toBe("Teacher workload");
  });

  it("rejects a title past the length cap", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      title: "t".repeat(RESEARCH_TITLE_MAX_LENGTH + 1),
    });

    expect(result.success).toBe(false);
  });

  it("accepts a title exactly at the length cap", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      title: "t".repeat(RESEARCH_TITLE_MAX_LENGTH),
    });

    expect(result.success).toBe(true);
  });

  it("rejects a paper type the schema does not define", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      paperType: "DISSERTATION",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a citation style the schema does not define", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      citationStyle: "HARVARD",
    });

    expect(result.success).toBe(false);
  });

  it("treats field of study as optional", () => {
    const { title, paperType, level, template, citationStyle } =
      validCreateInput;
    const result = createProjectSchema.safeParse({
      title,
      paperType,
      level,
      template,
      citationStyle,
    });

    expect(result.success).toBe(true);
  });

  it("normalises a blank field of study to null rather than an empty string", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      field: "   ",
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data.field).toBeNull();
  });

  it("rejects a field of study past its own cap", () => {
    const result = createProjectSchema.safeParse({
      ...validCreateInput,
      field: "f".repeat(RESEARCH_FIELD_MAX_LENGTH + 1),
    });

    expect(result.success).toBe(false);
  });

  it("falls back to the schema defaults when the optional choices are absent", () => {
    // The create dialog seeds citationStyle from the user's preference, but a
    // direct POST reaches the action without the form. Defaulting rather than
    // rejecting keeps that path working.
    const result = createProjectSchema.safeParse({ title: "A title" });

    expect(result.success).toBe(true);
    expect(result.success && result.data.paperType).toBe(
      ResearchPaperType.THESIS,
    );
    expect(result.success && result.data.template).toBe(ResearchTemplate.IMRAD);
  });
});

describe("renameProjectSchema", () => {
  it("accepts a project id and a new title", () => {
    const result = renameProjectSchema.safeParse({
      projectId: "clz0000000000000000000000",
      title: "A sharper title",
    });

    expect(result.success).toBe(true);
  });

  it("rejects a rename with no title", () => {
    const result = renameProjectSchema.safeParse({
      projectId: "clz0000000000000000000000",
      title: "",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a rename with no project id", () => {
    const result = renameProjectSchema.safeParse({
      projectId: "",
      title: "A sharper title",
    });

    expect(result.success).toBe(false);
  });
});

describe("archiveProjectSchema", () => {
  it("accepts archiving and unarchiving", () => {
    expect(
      archiveProjectSchema.safeParse({
        projectId: "clz0000000000000000000000",
        archived: true,
      }).success,
    ).toBe(true);

    expect(
      archiveProjectSchema.safeParse({
        projectId: "clz0000000000000000000000",
        archived: false,
      }).success,
    ).toBe(true);
  });

  it("rejects a missing archived flag rather than guessing which way it goes", () => {
    const result = archiveProjectSchema.safeParse({
      projectId: "clz0000000000000000000000",
    });

    expect(result.success).toBe(false);
  });
});
