export const sessionCookie = "nestegg-session";
export const deviceCookie = "nestegg-device";
export const pathHeader = "x-nestegg-path";

/** Returns a same-origin path, or "/" for anything that could lead elsewhere. */
export function safeNext(input: unknown) {
  // Browsers drop control characters and read a backslash as a slash.
  if (typeof input !== "string" || input.length > 2000 || /[\u0000-\u001f\u007f-\u009f\\]/.test(input)) return "/";
  if (!input.startsWith("/") || input.startsWith("//")) return "/";
  const base = "http://nestegg.invalid";
  const url = new URL(input, base);
  // Dot segments can collapse into a leading "//", which is another host.
  if (url.origin !== base || url.pathname.startsWith("//") || url.pathname === "/sign-in") return "/";
  return url.pathname + url.search + url.hash;
}

export function signInPath(path: unknown, failed = false) {
  const params = new URLSearchParams(failed ? { failed: "1" } : {});
  const next = safeNext(path);
  if (next !== "/") params.set("next", next);
  return params.size ? "/sign-in?" + params.toString() : "/sign-in";
}

export function secureRequest(forwardedProto: string | null) {
  return forwardedProto?.split(",")[0].trim().toLowerCase() === "https";
}

export function deviceLabel(userAgent: string | null) {
  const match = (table: [RegExp, string][]) => table.find(([pattern]) => pattern.test(userAgent ?? ""))?.[1];
  const browser = match([[/Edg(A|iOS)?\//, "Edge"], [/OPR\//, "Opera"], [/Firefox\/|FxiOS\//, "Firefox"],
    [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]]);
  const system = match([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"],
    [/Mac OS X/, "macOS"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]);
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown device";
}
