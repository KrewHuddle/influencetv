/**
 * License classification for discovered media.
 *
 * Output is advice for the copyright reviewer, never a clearance. A claimed
 * public-domain license still needs a human approval (see copyright.ts).
 */

export type LicenseClass =
  | "claims_public_domain" // CC0, Public Domain Mark, "public domain" rights field
  | "us_government_work" // NASA etc. — still check third-party material
  | "commercial_ok_attribution" // CC BY
  | "needs_reviewer" // share-alike or unrecognised license text
  | "reject_for_ad_supported" // non-commercial
  | "reject_for_derivatives" // no-derivatives (micro-episodes are edits)
  | "research_required"; // nothing stated

export interface LicenseFinding {
  licenseClass: LicenseClass;
  /** Short human label, e.g. "CC BY-SA 4.0". */
  label: string | null;
  attributionRequired: boolean;
  commercialUse: boolean | null;
  derivativeWorks: boolean | null;
  concerns: string[];
}

const CC_RE = /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)(?:\/([\d.]+))?/i;

/** Classify a license URL and/or free-text rights statement. */
export function classifyLicense(input: {
  licenseUrl?: string | null;
  rights?: string | null;
  usGovernment?: boolean;
}): LicenseFinding {
  const url = (input.licenseUrl ?? "").trim();
  const rights = (input.rights ?? "").trim();
  const text = `${url} ${rights}`.toLowerCase();
  const concerns: string[] = [];

  const cc = CC_RE.exec(url) ?? CC_RE.exec(rights);
  if (cc) {
    const kind = cc[1].toLowerCase();
    const code = cc[2].toLowerCase();
    const version = cc[3] ?? "";
    // Old CC "Public Domain Dedication" lived at /licenses/publicdomain/ — common on Internet Archive.
    if (kind === "publicdomain" || code === "publicdomain") {
      const label = code === "zero" ? `CC0 ${version}`.trim() : kind === "licenses" ? "CC Public Domain Dedication (legacy)" : "Public Domain Mark";
      return {
        licenseClass: "claims_public_domain",
        label,
        attributionRequired: false,
        commercialUse: true,
        derivativeWorks: true,
        concerns: ["Uploader's dedication/mark is a claim; verify the uploader held the rights."],
      };
    }
    const parts = code.split("-");
    const nc = parts.includes("nc");
    const nd = parts.includes("nd");
    const sa = parts.includes("sa");
    const label = `CC ${parts.map((p) => p.toUpperCase()).join("-")}${version ? ` ${version}` : ""}`;
    if (nc) {
      concerns.push("Non-commercial license: not usable for advertising-supported distribution.");
      return { licenseClass: "reject_for_ad_supported", label, attributionRequired: true, commercialUse: false, derivativeWorks: !nd, concerns };
    }
    if (nd) {
      concerns.push("No-derivatives license: edited micro-episodes are not permitted.");
      return { licenseClass: "reject_for_derivatives", label, attributionRequired: true, commercialUse: true, derivativeWorks: false, concerns };
    }
    if (sa) {
      concerns.push("Share-alike: derivative episodes may need to carry the same license. Reviewer must decide.");
      return { licenseClass: "needs_reviewer", label, attributionRequired: true, commercialUse: true, derivativeWorks: true, concerns };
    }
    return { licenseClass: "commercial_ok_attribution", label, attributionRequired: true, commercialUse: true, derivativeWorks: true, concerns };
  }

  // Wikimedia-style short names ("CC BY-SA 4.0", "Public domain").
  const shortCc = /\bcc[\s-]?(by(?:[\s-](?:nc|nd|sa))*)\b/i.exec(rights);
  if (shortCc) {
    return classifyLicense({
      licenseUrl: `https://creativecommons.org/licenses/${shortCc[1].toLowerCase().replace(/\s+/g, "-")}/`,
      rights: null,
    });
  }
  if (/\bcc0\b/i.test(rights)) {
    return classifyLicense({ licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" });
  }

  if (input.usGovernment) {
    return {
      licenseClass: "us_government_work",
      label: "US Government work",
      attributionRequired: false,
      commercialUse: true,
      derivativeWorks: true,
      concerns: [
        "May contain third-party material with its own rights.",
        "Agency logos and implied endorsement are restricted.",
      ],
    };
  }

  if (/public\s*domain|no known copyright|pd-?us/.test(text)) {
    return {
      licenseClass: "claims_public_domain",
      label: "Public domain (claimed)",
      attributionRequired: false,
      commercialUse: null,
      derivativeWorks: null,
      concerns: ["Rights statement claims public domain; verify publication, notice and renewal."],
    };
  }

  if (url || rights) {
    return {
      licenseClass: "needs_reviewer",
      label: url || rights.slice(0, 80),
      attributionRequired: false,
      commercialUse: null,
      derivativeWorks: null,
      concerns: ["Unrecognised license text."],
    };
  }

  return {
    licenseClass: "research_required",
    label: null,
    attributionRequired: false,
    commercialUse: null,
    derivativeWorks: null,
    concerns: ["No license or rights statement on the source."],
  };
}

/** Initial copyright status for a newly discovered asset. Never an approved status. */
export function initialCopyrightStatus(c: LicenseClass): "discovered" | "research_required" | "rejected" {
  if (c === "reject_for_ad_supported" || c === "reject_for_derivatives") return "rejected";
  if (c === "research_required") return "research_required";
  return "discovered";
}
