/**
 * The team shown on the Home page (Meet the team), in this order.
 *
 * To add a role under a name, fill in its role, for example:
 *   { name: "Shaaf", role: "Machine learning" },
 * An empty role shows the name only. Add or remove lines to match the team.
 */
export interface TeamMember {
  name: string;
  role: string;
}

export const TEAM: readonly TeamMember[] = [
  { name: "Mudasir", role: "" },
  { name: "Abdullah", role: "" },
  { name: "Shaaf", role: "" },
  { name: "Ammar", role: "" },
];

/** The line under the "Meet the team" heading. */
export const TEAM_NOTE = "Built in Pakistan.";

/** Up to two initials for a member's avatar ("Ali Khan" → "AK", "Shaaf" → "S"). Empty for no name. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}
