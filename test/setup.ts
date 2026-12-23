import { vi } from "vitest";

vi.mock("server-only", () => ({}));

// Who may sign in is each test's to set, whatever a local .env says.
delete process.env.INVITE_ONLY;
delete process.env.OWNER_EMAIL;
