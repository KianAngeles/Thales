import { AuthFormShell } from "@/app/_components/auth/auth-form-shell";

export default function SignupPage() {
  return (
    <AuthFormShell
      title="Create a workspace for structured study."
      description="Account creation will become the entry point for private documents, summaries, flashcards, and quizzes in the next implementation phase."
      submitLabel="Create account soon"
      alternateHref="/login"
      alternateLabel="Sign in"
      alternateText="Already have access?"
    />
  );
}
