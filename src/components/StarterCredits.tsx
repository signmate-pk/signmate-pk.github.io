import { useEffect, useState } from "react";
import { STARTER_FOLDER } from "../storage/starter";

interface ManifestSource {
  samples: number;
  name: string;
  licence: string;
}

interface Manifest {
  version: number;
  words: number;
  samples: number;
  sources: Record<string, ManifestSource>;
  note?: string;
}

/**
 * Where the shipped starter library comes from: names, licences and the credit CC BY 4.0 asks for.
 * Read from public/starter/manifest.json (next to the app, so it works offline).
 */
export function StarterCredits() {
  const [manifest, setManifest] = useState<Manifest | null | "none">(null);
  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<Manifest | "none"> => {
      try {
        const response = await fetch(new URL("manifest.json", new URL(STARTER_FOLDER, document.baseURI)).href);
        return response.ok ? ((await response.json()) as Manifest) : "none";
      } catch {
        return "none";
      }
    };
    void load().then((value) => {
      if (!cancelled) setManifest(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (manifest === null) return null;
  if (manifest === "none" || typeof manifest.sources !== "object") {
    return <p className="muted">This build has no starter library: SignBridge learns only from your own recordings.</p>;
  }
  return (
    <div className="starter-credits">
      <p className="muted">
        Starter library {manifest.version}: {manifest.words} words, {manifest.samples} recordings (hand and body landmarks only, no
        pictures or video), loaded on first start. Your own recordings always count more.
      </p>
      <ul>
        {Object.entries(manifest.sources).map(([id, source]) => (
          <li key={id}>
            <strong>{source.name}</strong> — {source.licence} ({source.samples} recordings)
          </li>
        ))}
      </ul>
    </div>
  );
}
