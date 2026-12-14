// Importing the factory services loads config/env, which exits the process when
// required variables are missing (as in CI). These tests never connect; give
// the config harmless local defaults, as the transit tests do.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import { classifyLicense, initialCopyrightStatus } from "../services/factory/licenses";
import { hostAllowed, isPrivateAddress, safeRequest } from "../services/factory/safeFetch";
import { buildIaQuery, normalizeIaFiles, normalizeIaDoc } from "../services/factory/sources/internetArchive";
import { parseRuntime, estimateMicroEpisodes } from "../services/factory/sources/types";
import { approvalBlockers, canTransition, type CopyrightRecordRow } from "../services/factory/copyright";

describe("license classification", () => {
  it("rejects non-commercial for ad-supported use", () => {
    const r = classifyLicense({ licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/" });
    expect(r.licenseClass).toBe("reject_for_ad_supported");
    expect(initialCopyrightStatus(r.licenseClass)).toBe("rejected");
  });
  it("rejects no-derivatives for edited episodes", () => {
    expect(classifyLicense({ licenseUrl: "https://creativecommons.org/licenses/by-nd/3.0/" }).licenseClass).toBe("reject_for_derivatives");
  });
  it("routes share-alike to a reviewer", () => {
    expect(classifyLicense({ rights: "CC BY-SA 4.0" }).licenseClass).toBe("needs_reviewer");
  });
  it("treats CC0 / PDM as a claim, never approved", () => {
    const r = classifyLicense({ licenseUrl: "http://creativecommons.org/publicdomain/mark/1.0/" });
    expect(r.licenseClass).toBe("claims_public_domain");
    expect(initialCopyrightStatus(r.licenseClass)).toBe("discovered");
  });
  it("legacy CC public-domain dedication URL is a PD claim, not CC BY", () => {
    expect(classifyLicense({ licenseUrl: "http://creativecommons.org/licenses/publicdomain/" }).licenseClass).toBe("claims_public_domain");
  });
  it("CC BY is commercial with attribution", () => {
    const r = classifyLicense({ licenseUrl: "https://creativecommons.org/licenses/by/4.0/" });
    expect(r).toMatchObject({ licenseClass: "commercial_ok_attribution", attributionRequired: true });
  });
  it("nothing stated → research required", () => {
    expect(initialCopyrightStatus(classifyLicense({}).licenseClass)).toBe("research_required");
  });
});

describe("SSRF guard", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("207.241.224.2")).toBe(false);
  });
  it("matches host allowlists exactly or by subdomain wildcard", () => {
    expect(hostAllowed("archive.org", ["archive.org", "*.archive.org"])).toBe(true);
    expect(hostAllowed("ia800.us.archive.org", ["*.archive.org"])).toBe(true);
    expect(hostAllowed("evilarchive.org", ["*.archive.org"])).toBe(false);
    expect(hostAllowed("archive.org.evil.com", ["archive.org"])).toBe(false);
  });
  it("refuses http, raw IPs and unlisted hosts before connecting", async () => {
    await expect(safeRequest({ url: "http://archive.org/x", allowedHosts: ["archive.org"] })).rejects.toMatchObject({ code: "NOT_HTTPS" });
    await expect(safeRequest({ url: "https://169.254.169.254/latest", allowedHosts: ["*"] })).rejects.toMatchObject({ code: "HOST_NOT_ALLOWED" });
    await expect(safeRequest({ url: "https://example.com/", allowedHosts: ["archive.org"] })).rejects.toMatchObject({ code: "HOST_NOT_ALLOWED" });
  });
  it("refuses an allowlisted name that resolves to a private address", async () => {
    await expect(safeRequest({ url: "https://localhost/", allowedHosts: ["localhost"] })).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
  });
});

describe("Internet Archive normalisation", () => {
  it("builds a scoped query", () => {
    expect(buildIaQuery({ query: '"Angel and the Badman"', collection: "feature_films", yearFrom: 1940, yearTo: 1950 }))
      .toBe('mediatype:movies AND ("Angel and the Badman") AND collection:(feature_films) AND year:[1940 TO 1950]');
    expect(buildIaQuery({ query: "*", collection: "classic_tv; DROP" })).toBe("mediatype:movies AND collection:(classic_tvDROP)");
  });
  it("picks video files from the manifest and ranks the best first", () => {
    const files = normalizeIaFiles("abc", [
      { name: "__ia_thumb.jpg", format: "Item Tile", size: "6699", source: "original" },
      { name: "movie.avi", format: "Cinepack", size: "735205376", source: "original", height: "352", md5: "A".repeat(32) },
      { name: "movie.mp4", format: "h.264", size: "556999382", source: "derivative", height: "352" },
      { name: "sub dir/clip 1.mp4", format: "h.264", size: "100", source: "derivative", height: "720" },
    ]);
    expect(files[0].name).toBe("sub dir/clip 1.mp4");
    expect(files[0].downloadUrl).toBe("https://archive.org/download/abc/sub%20dir/clip%201.mp4");
    expect(files.find((f) => f.name === "movie.avi")?.md5).toBe("a".repeat(32));
    expect(files.find((f) => f.name === "__ia_thumb.jpg")?.isVideo).toBe(false);
  });
  it("normalises docs with array fields", () => {
    const r = normalizeIaDoc({ identifier: "x", title: ["T"], year: "1947", creator: "A", collection: ["feature_films"], runtime: "1:40:00" });
    expect(r).toMatchObject({ title: "T", year: 1947, creators: ["A"], runtimeSeconds: 6000 });
  });
});

describe("runtime + yield", () => {
  it("parses common runtime formats", () => {
    expect(parseRuntime("1:40:23")).toBe(6023);
    expect(parseRuntime("100 minutes")).toBe(6000);
    expect(parseRuntime("25:30")).toBe(1530);
    expect(parseRuntime("5568.9")).toBe(5569);
    expect(parseRuntime(null)).toBeNull();
  });
  it("estimates ~5-minute micro-episodes", () => {
    expect(estimateMicroEpisodes(6000)).toBe(17);
    expect(estimateMicroEpisodes(60)).toBeNull();
  });
});

describe("copyright approval gate", () => {
  const base: CopyrightRecordRow = {
    id: "r", asset_id: "a", status: "pending_review", original_release_date: null, country_of_origin: null,
    commercial_use: null, derivative_works: null, streaming: null, ad_supported: null, public_domain_basis: null,
    license_type: null, geographic_restrictions: null, permission_expires_at: null,
  };
  it("blocks approval until research is complete", () => {
    const b = approvalBlockers(base, 0, "approved_public_domain");
    expect(b).toEqual(expect.arrayContaining(["Original release date", "Country of origin", "Public-domain basis"]));
    expect(b.length).toBeGreaterThanOrEqual(8);
  });
  it("allows approval with full research and real evidence", () => {
    const full = { ...base, original_release_date: "1947-02-15", country_of_origin: "US", commercial_use: true, derivative_works: true, streaming: true, ad_supported: true, public_domain_basis: "Not renewed" };
    expect(approvalBlockers(full, 1, "approved_public_domain")).toEqual([]);
    expect(approvalBlockers(full, 0, "approved_public_domain")).toHaveLength(1);
  });
  it("a denied permission forces 'approved with restrictions'", () => {
    const r = { ...base, original_release_date: "1950-01-01", country_of_origin: "US", commercial_use: true, derivative_works: true, streaming: true, ad_supported: false, public_domain_basis: "x" };
    expect(approvalBlockers(r, 1, "approved_public_domain")).toContain("A denied permission requires 'approved with restrictions'");
    expect(approvalBlockers(r, 1, "approved_with_restrictions")).toEqual([]);
  });
  it("cannot jump from discovered straight to approved", () => {
    expect(canTransition("discovered", "approved_public_domain")).toBe(false);
    expect(canTransition("pending_review", "approved_public_domain")).toBe(true);
  });
});
