// Reading a pasted list of emails to invite.

export const MAX_INVITES = 100;

/** Room for 100 long emails with names in front of them. */
export const MAX_INVITE_TEXT_LENGTH = 50_000;

export type InviteResult = {
  added: number;
  alreadyInvited: number;
  /** What couldn't be read, as it was written. */
  invalid: string[];
  /** Set when nothing was added, to say why. */
  message?: string;
};

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** The email trimmed and in lower case, or null if it isn't one. */
export function readEmail(text: string): string | null {
  const email = text.trim();
  return email.length <= 254 && EMAIL.test(email) ? email.toLowerCase() : null;
}

/** Splits on new lines, commas, semicolons and spaces. `Ana Cruz <ana@school.edu>` is one email. */
export function parseInviteEmails(text: string): { emails: string[]; invalid: string[] } {
  const emails = new Set<string>();
  const invalid = new Set<string>();

  // A quoted name can hold a comma: "Cruz, Ana" <ana@school.edu>
  const parts = text.replace(/"[^"\r\n]*"[ \t]*(?=<)/g, "").split(/[\r\n,;]/);

  for (const part of parts) {
    let unread: string[] = [];
    const reject = () => {
      if (unread.length > 0) invalid.add(unread.join(" "));
      unread = [];
    };

    for (const word of part.replace(/</g, " <").replace(/>/g, "> ").split(/\s+/)) {
      if (!word) continue;

      const bracketed = word.startsWith("<") && word.endsWith(">");
      const email = readEmail(bracketed ? word.slice(1, -1) : word);

      if (!email) {
        unread.push(word);
        continue;
      }

      // Words before <email> are the student's name, unless they were a try at an email.
      if (bracketed) unread = unread.filter((entry) => entry.includes("@"));
      reject();
      emails.add(email);
    }

    reject();
  }

  return { emails: [...emails], invalid: [...invalid] };
}
