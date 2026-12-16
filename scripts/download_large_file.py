"""
Downloads one large file over many parallel HTTP range requests, resumably.

  python -P scripts/download_large_file.py <url> <output file> [--size BYTES] [--connections 16]

Some servers (e.g. Mendeley Data's file storage) give each connection only ~70 KB/s, so one big file
would take many hours; 16 connections at once are ~16x faster. Each part is saved in <output>.parts/
and continued where it stopped if the command is run again. When all parts are complete they are
joined, the size is checked, and the parts are deleted.
"""

from __future__ import annotations

import argparse
import sys
import threading
import time
import urllib.request
from pathlib import Path

USER_AGENT = "signbridge-dataset-download"


def resolve(url: str) -> tuple[str, int]:
    """Follows redirects once and returns the final URL and the file size (HEAD request)."""
    request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.headers.get("Accept-Ranges", "").lower() != "bytes":
            print("Warning: the server does not announce range support; parts may fail.")
        return response.geturl(), int(response.headers.get("Content-Length", "0"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("url")
    parser.add_argument("output")
    parser.add_argument("--size", type=int, default=0, help="expected size in bytes (checked at the end)")
    parser.add_argument("--connections", type=int, default=16)
    args = parser.parse_args()

    out = Path(args.output).resolve()
    if out.exists() and args.size and out.stat().st_size == args.size:
        print(f"Already complete: {out}")
        return
    final_url, size = resolve(args.url)
    if args.size and size and size != args.size:
        sys.exit(f"The server reports {size} bytes, expected {args.size}. The file may have changed; not downloading.")
    total = args.size or size
    if total <= 0:
        sys.exit("The server did not report the file size; pass --size.")

    parts_dir = out.with_name(out.name + ".parts")
    parts_dir.mkdir(parents=True, exist_ok=True)
    count = max(1, args.connections)
    step = -(-total // count)
    ranges = [(i * step, min(total, (i + 1) * step) - 1) for i in range(count)]
    done = [0] * count
    errors: list[str] = []

    def worker(index: int) -> None:
        start, end = ranges[index]
        part = parts_dir / f"{index:03d}"
        want = end - start + 1
        last = "stopped early"
        for attempt in range(30):
            have = part.stat().st_size if part.exists() else 0
            done[index] = have
            if have >= want:
                return
            try:
                headers = {"Range": f"bytes={start + have}-{end}", "User-Agent": USER_AGENT}
                request = urllib.request.Request(final_url, headers=headers)
                with urllib.request.urlopen(request, timeout=60) as response, open(part, "ab") as file:
                    if response.status != 206:
                        raise RuntimeError(f"server answered {response.status} instead of 206 (partial content)")
                    while chunk := response.read(256 * 1024):
                        file.write(chunk)
                        done[index] += len(chunk)
            except Exception as error:  # dropped connection: continue this part after a short wait
                last = str(error)
                time.sleep(min(30, 2 * (attempt + 1)))
        if (part.stat().st_size if part.exists() else 0) < want:
            errors.append(f"part {index}: {last}")

    print(f"Downloading {total / 1e6:,.0f} MB over {count} connections → {out}")
    threads = [threading.Thread(target=worker, args=(i,), daemon=True) for i in range(count)]
    started = time.time()
    for thread in threads:
        thread.start()
    last_print = 0.0
    while any(thread.is_alive() for thread in threads):
        time.sleep(2)
        if time.time() - last_print >= 30:
            last_print = time.time()
            got = sum(done)
            rate = got / 1e6 / max(time.time() - started, 1)
            print(f"  {time.strftime('%H:%M:%S')}  {got / 1e6:,.0f} / {total / 1e6:,.0f} MB  ({rate:.2f} MB/s this run)", flush=True)
    if errors:
        sys.exit("Some parts did not finish; run the same command again to continue:\n  " + "\n  ".join(errors))

    with open(out, "wb") as target:
        for index in range(count):
            with open(parts_dir / f"{index:03d}", "rb") as part:
                while chunk := part.read(8 * 1024 * 1024):
                    target.write(chunk)
    if out.stat().st_size != total:
        sys.exit(f"Size check failed: {out.stat().st_size} bytes instead of {total}. Delete {out} and run again.")
    for index in range(count):
        (parts_dir / f"{index:03d}").unlink()
    parts_dir.rmdir()
    print(f"Done: {out} ({total:,} bytes) in {(time.time() - started) / 60:.1f} min")


if __name__ == "__main__":
    main()
