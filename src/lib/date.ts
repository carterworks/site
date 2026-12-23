// A post's date is a calendar day, parsed as midnight UTC, so any other zone
// west of it would name the day before.
export function formatDateLong(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
