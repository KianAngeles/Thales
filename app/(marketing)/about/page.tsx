import { permanentRedirect } from "next/navigation";

// The home page says what this page used to.
export default function AboutPage() {
  permanentRedirect("/");
}
