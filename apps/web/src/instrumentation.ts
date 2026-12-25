// Runs once when a Next.js server instance starts.
export function register() {
  // Plain HTTP origins are local runs, including `next start` in tests.
  if (
    process.env.NODE_ENV !== "production" ||
    !process.env.WEB_ORIGIN?.startsWith("https:")
  )
    return;
  const missing = [
    (process.env.BFF_SHARED_SECRET?.length ?? 0) < 32 &&
      "BFF_SHARED_SECRET (at least 32 characters)",
    !process.env.WEB_CLIENT_IP_HEADER && "WEB_CLIENT_IP_HEADER",
  ].filter(Boolean);
  if (missing.length)
    console.error(
      `Configuration error: ${missing.join(" and ")} not set. All visitors share one API rate limit.`,
    );
}
