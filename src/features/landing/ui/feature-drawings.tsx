import type { ReactNode } from "react";
import styles from "./landing.module.css";

// The small drawings beside the features. Same shapes as in
// docs/brand/home-page/prototype.html; a test compares the two.
function Drawing({ children }: { children: ReactNode }) {
  return (
    <svg className={styles.drawing} viewBox="0 0 220 104" aria-hidden="true">
      {children}
    </svg>
  );
}

export function LibraryDrawing() {
  return (
    <Drawing>
      <rect x="30" y="14" width="62" height="82" rx="4" fill="#1a1a1a" stroke="#444" />
      <rect x="66" y="8" width="66" height="88" rx="4" fill="#1f1f1f" stroke="#4a4a4a" />
      <rect x="106" y="4" width="70" height="94" rx="4" fill="#f4f4f3" />
      <rect x="116" y="16" width="36" height="6" rx="3" fill="#333" />
      <rect x="116" y="30" width="50" height="4" rx="3" fill="#bbb" />
      <rect x="116" y="40" width="46" height="4" rx="3" fill="#bbb" />
      <rect x="116" y="50" width="50" height="7" rx="3" fill="#e8b975" />
      <rect x="116" y="63" width="44" height="4" rx="3" fill="#bbb" />
      <rect x="116" y="73" width="50" height="4" rx="3" fill="#bbb" />
    </Drawing>
  );
}

export function FlashcardsDrawing() {
  return (
    <Drawing>
      <rect x="44" y="6" width="140" height="70" rx="7" fill="#111" stroke="#333" />
      <rect x="36" y="15" width="140" height="70" rx="7" fill="#141414" stroke="#3a3a3a" />
      <rect x="28" y="24" width="140" height="72" rx="7" fill="#1b1b1b" stroke="#555" />
      <rect x="42" y="40" width="92" height="7" rx="3" fill="#ededed" />
      <rect x="42" y="54" width="64" height="7" rx="3" fill="#ededed" />
      <rect x="42" y="78" width="40" height="6" rx="3" fill="#e8b975" />
    </Drawing>
  );
}

export function QuizzesDrawing() {
  return (
    <Drawing>
      <rect x="24" y="8" width="172" height="24" rx="5" fill="#171717" stroke="#3a3a3a" />
      <rect x="36" y="17" width="80" height="6" rx="3" fill="#666" />
      <rect x="24" y="40" width="172" height="24" rx="5" fill="#ededed" />
      <rect x="36" y="49" width="102" height="6" rx="3" fill="#222" />
      <rect x="24" y="72" width="172" height="24" rx="5" fill="#171717" stroke="#3a3a3a" />
      <rect x="36" y="81" width="66" height="6" rx="3" fill="#666" />
      <path d="M172 52l5 5 9-10" fill="none" stroke="#171717" strokeWidth="2.5" />
    </Drawing>
  );
}

export function StudyPartnerDrawing() {
  return (
    <Drawing>
      <rect x="108" y="6" width="92" height="26" rx="9" fill="#2c2c2c" />
      <rect x="120" y="16" width="66" height="6" rx="3" fill="#aaa" />
      <rect x="20" y="46" width="150" height="7" rx="3" fill="#8a8a8a" />
      <rect x="20" y="60" width="54" height="7" rx="3" fill="#8a8a8a" />
      <rect x="80" y="60" width="96" height="7" rx="3" fill="#e8b975" />
      <rect x="20" y="74" width="82" height="7" rx="3" fill="#8a8a8a" />
      <rect x="20" y="90" width="58" height="10" rx="3" fill="none" stroke="#e8b975" />
    </Drawing>
  );
}

export function ResearchDrawing() {
  return (
    <Drawing>
      <rect x="20" y="6" width="38" height="42" rx="4" fill="#181818" stroke="#333" />
      <rect x="26" y="14" width="24" height="4" rx="3" fill="#777" />
      <rect x="26" y="22" width="18" height="4" rx="3" fill="#444" />
      <rect x="66" y="6" width="38" height="42" rx="4" fill="#181818" stroke="#e8b975" />
      <rect x="72" y="14" width="24" height="4" rx="3" fill="#777" />
      <rect x="72" y="30" width="16" height="8" rx="2" fill="#e8b975" />
      <rect x="112" y="6" width="38" height="42" rx="4" fill="#181818" stroke="#333" />
      <rect x="118" y="14" width="24" height="4" rx="3" fill="#777" />
      <rect x="118" y="22" width="18" height="4" rx="3" fill="#444" />
      <rect x="158" y="6" width="38" height="42" rx="4" fill="#181818" stroke="#333" />
      <rect x="164" y="14" width="24" height="4" rx="3" fill="#777" />
      <rect x="164" y="22" width="18" height="4" rx="3" fill="#444" />
      <rect x="20" y="54" width="38" height="42" rx="4" fill="#181818" stroke="#e8b975" />
      <rect x="26" y="62" width="24" height="4" rx="3" fill="#777" />
      <rect x="26" y="78" width="16" height="8" rx="2" fill="#e8b975" />
      <rect x="66" y="54" width="38" height="42" rx="4" fill="#181818" stroke="#333" />
      <rect x="72" y="62" width="24" height="4" rx="3" fill="#777" />
      <rect x="72" y="70" width="18" height="4" rx="3" fill="#444" />
      <rect x="112" y="54" width="38" height="42" rx="4" fill="#181818" stroke="#333" />
      <rect x="118" y="62" width="24" height="4" rx="3" fill="#777" />
      <rect x="118" y="70" width="18" height="4" rx="3" fill="#444" />
      <rect x="158" y="54" width="38" height="42" rx="4" fill="#181818" stroke="#e8b975" />
      <rect x="164" y="62" width="24" height="4" rx="3" fill="#777" />
      <rect x="164" y="78" width="16" height="8" rx="2" fill="#e8b975" />
    </Drawing>
  );
}

export function DraftDrawing() {
  return (
    <Drawing>
      <rect x="20" y="4" width="92" height="94" rx="5" fill="#1b1b1b" stroke="#555" />
      <rect x="30" y="16" width="58" height="7" rx="3" fill="#ededed" />
      <rect x="30" y="32" width="70" height="5" rx="3" fill="#999" />
      <rect x="30" y="42" width="64" height="5" rx="3" fill="#999" />
      <rect x="30" y="52" width="70" height="5" rx="3" fill="#999" />
      <rect x="30" y="66" width="24" height="9" rx="2" fill="#e8b975" />
      <rect x="122" y="4" width="78" height="94" rx="5" fill="none" stroke="#3a3a3a" />
      <rect x="132" y="16" width="40" height="5" rx="3" fill="#5a5a5a" />
      <rect x="132" y="28" width="56" height="5" rx="3" fill="#444" />
      <rect x="132" y="38" width="50" height="5" rx="3" fill="#444" />
      <rect x="132" y="48" width="56" height="5" rx="3" fill="#444" />
    </Drawing>
  );
}
