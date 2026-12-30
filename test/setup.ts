import { vi } from "vitest";

vi.mock("server-only", () => ({}));

// No test reaches a real database, whatever .env or the shell says. Nothing
// listens at this address. A test with its own database sets its own.
process.env.DATABASE_URL = "postgresql://nobody@127.0.0.1:1/none";
process.env.DIRECT_URL = process.env.DATABASE_URL;

// Who may sign in is each test's to set, whatever a local .env says.
delete process.env.INVITE_ONLY;
delete process.env.OWNER_EMAIL;
