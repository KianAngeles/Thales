import { AuthFormShell } from "@/app/_components/auth/auth-form-shell";

export default function LoginPage() {
  return (
    <AuthFormShell
      title="Return to your study workspace."
      description="Sign in will connect your saved documents, generated outputs, and dashboard activity once Phase 2 wiring is added."
      submitLabel="Sign in soon"
      alternateHref="/signup"
      alternateLabel="Create an account"
      alternateText="Need a workspace?"
    />
  );
}
