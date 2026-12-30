// The npm registry, as the dependency checks see it (ADR-0009). Read-only, no credentials. Metadata comes from the
// package document; critical vulnerabilities from the registry's bulk advisory endpoint, the one `npm audit` uses.
import type { PackageRegistry } from "./product-packages.ts";
import type { PackageInfo } from "./verify.ts";

const REGISTRY = "https://registry.npmjs.org";

interface PackageDocument {
  name: string;
  time?: Record<string, string>;
  versions?: Record<string, { license?: unknown; hasInstallScript?: boolean; scripts?: Record<string, string> }>;
}

const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"];

export function npmRegistry(fetchImpl: typeof fetch = fetch, base = REGISTRY): PackageRegistry {
  type Advisories = Record<string, { id?: unknown; url?: unknown; severity?: unknown }[]>;
  const advisories = async (packages: Readonly<Record<string, readonly string[]>>): Promise<Advisories> => {
    const res = await fetchImpl(`${base}/-/npm/v1/security/advisories/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(packages),
    });
    if (!res.ok) throw new Error(`advisory endpoint answered ${res.status}`);
    return (await res.json()) as Advisories;
  };
  return {
    async packageInfo(name) {
      const res = await fetchImpl(`${base}/${name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name)}`, {
        headers: { accept: "application/json" },
      });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`registry answered ${res.status} for ${name}`);
      const doc = (await res.json()) as PackageDocument;
      if (doc.name !== name) return undefined;
      const created = doc.time?.["created"];
      if (!created) throw new Error(`registry gave no creation time for ${name}`);
      const versions: PackageInfo["versions"] = {};
      for (const [v, m] of Object.entries(doc.versions ?? {})) {
        const published = doc.time?.[v];
        if (!published) continue;
        versions[v] = {
          publishedAt: new Date(published),
          license: typeof m.license === "string" ? m.license : undefined,
          hasInstallScript: m.hasInstallScript === true || INSTALL_SCRIPTS.some((s) => m.scripts?.[s] !== undefined),
        };
      }
      return { name: doc.name, created: new Date(created), versions };
    },

    async criticalVulnerabilities(name, version) {
      return ((await advisories({ [name]: [version] }))[name] ?? []).filter((a) => a.severity === "critical").map((a) => String(a.url ?? a.id));
    },

    async criticalAmong(packages) {
      return Object.entries(await advisories(packages)).flatMap(([name, found]) =>
        found.filter((a) => a.severity === "critical").map((a) => `${name}@${(packages[name] ?? []).join(" or ")}: ${String(a.url ?? a.id)}`));
    },
  };
}
