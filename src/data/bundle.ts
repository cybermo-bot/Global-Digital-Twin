// Data bundle integrity: every file listed in public/data/bundle.json is re-hashed (SHA-256)
// and compared, so the system check screen can show that the offline bundle is complete and intact.

export interface BundleFile {
  path: string;
  bytes: number;
  sha256: string;
}

export interface BundleCheck {
  checked: number;
  ok: number;
  missing: string[];
  mismatched: string[];
  totalBytes: number;
  ms: number;
  manifest: boolean;
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyBundle(base: string, sampleAll = true): Promise<BundleCheck> {
  const t0 = performance.now();
  const out: BundleCheck = { checked: 0, ok: 0, missing: [], mismatched: [], totalBytes: 0, ms: 0, manifest: false };
  let files: BundleFile[] = [];
  try {
    const r = await fetch(`${base}/bundle.json`);
    if (!r.ok) throw new Error();
    const j = (await r.json()) as { files: BundleFile[] };
    files = j.files ?? [];
    out.manifest = true;
  } catch {
    out.ms = performance.now() - t0;
    return out;
  }
  const list = sampleAll ? files : files.slice(0, 20);
  await Promise.all(
    list.map(async (f) => {
      out.checked++;
      try {
        const rel = f.path.replace(/^public\/data\//, '').replace(/^data\//, '');
        const r = await fetch(`${base}/${rel}`);
        if (!r.ok) {
          out.missing.push(f.path);
          return;
        }
        const buf = await r.arrayBuffer();
        out.totalBytes += buf.byteLength;
        if ((await sha256(buf)) === f.sha256) out.ok++;
        else out.mismatched.push(f.path);
      } catch {
        out.missing.push(f.path);
      }
    }),
  );
  out.ms = performance.now() - t0;
  return out;
}
