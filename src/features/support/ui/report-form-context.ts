"use client";

import { createContext } from "react";

/** What a link knows about the problem. */
export type ReportAbout = { reference?: string; messageId?: string };

/**
 * Opens the report form. Null outside the app and for a visitor. Kept apart from
 * the form, so the pages that only show the address don't download it.
 */
export const ReportFormContext = createContext<((about: ReportAbout) => void) | null>(null);
