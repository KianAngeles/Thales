import { describe, expect, it } from "vitest";
import {
  MAX_EMAIL_BYTES,
  MAX_EMAIL_CHARACTERS,
  MAX_PASSWORD_BYTES,
  MAX_PASSWORD_CHARACTERS,
  signInSchema,
  signUpSchema,
} from "@/src/features/auth/domain/schemas";

describe("credential schemas", () => {
  it("normalizes ordinary credentials without changing the password", () => {
    const result = signInSchema.parse({
      email: "  Student@Example.COM  ",
      password: " Keep My Spaces ",
    });

    expect(result).toEqual({
      email: "student@example.com",
      password: " Keep My Spaces ",
    });
  });

  it("caps the raw email before whitespace normalization", () => {
    const result = signInSchema.safeParse({
      email: `${" ".repeat(MAX_EMAIL_CHARACTERS)}a@b.co`,
      password: "valid-password",
    });

    expect(result.success).toBe(false);
  });

  it("rejects multibyte credentials that exceed their UTF-8 byte caps", () => {
    const oversizedEmail = `${"界".repeat(Math.floor(MAX_EMAIL_BYTES / 3) + 1)}@x.io`;
    const oversizedPassword = "界".repeat(
      Math.floor(MAX_PASSWORD_BYTES / 3) + 1,
    );

    expect(oversizedEmail.length).toBeLessThanOrEqual(MAX_EMAIL_CHARACTERS);
    expect(oversizedPassword.length).toBeLessThanOrEqual(
      MAX_PASSWORD_CHARACTERS,
    );
    expect(
      signInSchema.safeParse({
        email: oversizedEmail,
        password: "valid-password",
      }).success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({
        email: "student@example.com",
        password: oversizedPassword,
      }).success,
    ).toBe(false);
  });
});
