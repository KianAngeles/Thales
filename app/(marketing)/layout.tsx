import type { ReactNode } from "react";
import { MarketingHeader } from "@/app/_components/layout/marketing-header";

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <MarketingHeader />
      {children}
    </div>
  );
}
