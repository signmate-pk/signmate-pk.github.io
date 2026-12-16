"""
Downloads a list of single files from a Kaggle dataset or competition, resumably.

  python -P scripts/kaggle_download.py --dataset sohier/461054610546105 --dest E:/datasets/asl-signs-rerun --list E:/datasets/asl-signs-rerun/_wanted.txt
  python -P scripts/kaggle_download.py --competition asl-signs --dest E:/datasets/asl-signs-train --file train.csv

Sign in first with `kaggle auth login` (a browser sign-in; this script never sees a password or token).
Files already on disk are skipped, so the command can be stopped and started again (a file cut off by a
crash or shutdown is noticed and downloaded again). Each file keeps its
folder (videos/123.mp4 → <dest>/videos/123.mp4). Failures are retried, then written to <dest>/_failed.txt.
"""

from __future__ import annotations

import argparse
import os
import struct
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

try:
    from kaggle.api.kaggle_api_extended import KaggleApi
except ImportError:  # pragma: no cover
    sys.exit("The Kaggle package is not installed: python -m pip install --user kaggle six")


def safe_relative(name: str) -> bool:
    parts = name.split("/")
    return bool(name) and "\\" not in name and ":" not in name and not name.startswith("/") and all(p not in ("", ".", "..") for p in parts)


PARQUET = {".parquet", ".parqet"}  # the Rerun Set's labels file really is called labels.parqet


def mp4_complete(path: Path, size: int) -> bool:
    """An MP4 is a chain of boxes (4-byte length + 4-byte type). A whole file's boxes add up to its size
    and include the 'moov' index; a cut-off file ends in the middle of a box."""
    with open(path, "rb") as file:
        position, kinds = 0, set()
        while position < size:
            file.seek(position)
            head = file.read(16)
            if len(head) < 8:
                return False
            length, kind = struct.unpack(">I4s", head[:8])
            if length == 1:  # 64-bit length follows
                if len(head) < 16:
                    return False
                length = struct.unpack(">Q", head[8:16])[0]
            elif length == 0:  # box runs to the end of the file
                length = size - position
            if length < 8:
                return False
            kinds.add(kind)
            position += length
    return position == size and b"moov" in kinds


def is_complete(path: Path) -> bool:
    """Downloaded and whole. Parquet files start and end with the 4 bytes PAR1; MP4s are checked box by
    box; other files only need to be non-empty."""
    try:
        size = path.stat().st_size
        if size == 0:
            return False
        suffix = path.suffix.lower()
        if suffix in PARQUET:
            if size < 8:
                return False
            with open(path, "rb") as file:
                head = file.read(4)
                file.seek(-4, os.SEEK_END)
                return head == b"PAR1" and file.read(4) == b"PAR1"
        if suffix == ".mp4":
            return mp4_complete(path, size)
        return True
    except OSError:
        return False


_local = threading.local()


def api() -> KaggleApi:
    """One authenticated client per worker thread."""
    if not hasattr(_local, "api"):
        client = KaggleApi()
        client.authenticate()
        # It prints the dataset URL on every single-file download; that would bury the progress line.
        client._print_dataset_url_and_license = lambda *args, **kwargs: None  # type: ignore[method-assign]
        _local.api = client
    return _local.api


class RateLimit:
    """Kaggle limits single-file downloads per time window and answers 429 with Retry-After (seconds).
    Then every worker waits that long; a 429 is not counted as a failed attempt."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.until = 0.0
        self.pauses = 0
        self.paused_seconds = 0.0

    def wait(self) -> None:
        while True:
            with self.lock:
                remaining = self.until - time.time()
            if remaining <= 0:
                return
            time.sleep(min(remaining, 5))

    def hit(self, retry_after: float) -> None:
        with self.lock:
            now = time.time()
            until = now + retry_after + 2
            if until > self.until:
                already_paused = self.until > now
                self.paused_seconds += until - max(self.until, now)
                self.until = until
                if not already_paused:  # other workers hitting the same window are the same pause
                    self.pauses += 1
                    print(f"  {time.strftime('%H:%M:%S')}  Kaggle asked to wait {retry_after:.0f} s (rate limit); pausing all downloads", flush=True)


limit = RateLimit()


def retry_after(error: Exception) -> float | None:
    """Seconds to wait when the error is Kaggle's 429, else None."""
    response = getattr(error, "response", None)
    if response is None or getattr(response, "status_code", None) != 429:
        return None
    try:
        return max(5.0, float(response.headers.get("retry-after", 60)))
    except (TypeError, ValueError):
        return 60.0


def fetch(kind: str, source: str, name: str, dest: Path, attempts: int = 3) -> int:
    """Downloads one file (unless present) and returns its size in bytes."""
    target = dest / name
    if is_complete(target):
        return 0
    if target.exists():
        target.unlink()  # cut off earlier: start this file again from the beginning
    last: Exception | None = None
    failures = 0
    while failures < attempts:
        limit.wait()
        try:
            if kind == "dataset":
                api().dataset_download_file(source, name, path=str(dest), quiet=True, unzip=True)
            else:
                api().competition_download_file(source, name, path=str(dest), quiet=True, unzip=True)
            return target.stat().st_size if target.exists() else 0
        except Exception as error:
            wait = retry_after(error)
            if wait is not None:
                limit.hit(wait)
                continue
            last = error  # network hiccup or a refused file: a few quick retries
            failures += 1
            time.sleep(3 * failures)
    raise RuntimeError(f"{name}: {last}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--dataset", help="owner/dataset-slug")
    source.add_argument("--competition", help="competition slug, e.g. asl-signs")
    parser.add_argument("--dest", required=True, help="folder to download into")
    names = parser.add_mutually_exclusive_group(required=True)
    names.add_argument("--list", help="text file with one dataset path per line")
    names.add_argument("--file", action="append", help="a single dataset path (repeatable)")
    parser.add_argument("--limit", type=int, default=0, help="only the first N files (a speed test)")
    parser.add_argument("--workers", type=int, default=4, help="parallel downloads (default 4)")
    args = parser.parse_args()

    kind, slug = ("dataset", args.dataset) if args.dataset else ("competition", args.competition)
    dest = Path(args.dest).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    wanted = args.file or [line.strip() for line in Path(args.list).read_text(encoding="utf-8").splitlines() if line.strip()]
    unsafe = [name for name in wanted if not safe_relative(name)]
    wanted = [name for name in wanted if safe_relative(name)]
    if unsafe:
        print(f"Refusing {len(unsafe)} unsafe paths, e.g. {unsafe[0]!r}")
    if args.limit:
        wanted = wanted[: args.limit]
    todo = [name for name in wanted if not is_complete(dest / name)]
    cut_off = sum(1 for name in todo if (dest / name).exists())
    print(f"{kind} {slug}: {len(wanted)} files wanted, {len(wanted) - len(todo)} already here, {len(todo)} to download → {dest}")
    if cut_off:
        print(f"  ({cut_off} of them are on disk but cut off, so they are downloaded again)")
    if not todo:
        return

    api()  # fail early with Kaggle's own message if not signed in
    started = time.time()
    done = 0
    total_bytes = 0
    failed: list[str] = []
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = {pool.submit(fetch, kind, slug, name, dest): name for name in todo}
        for future in as_completed(futures):
            try:
                total_bytes += future.result()
            except Exception as error:
                failed.append(futures[future])
                print(f"\n  failed: {error}")
            done += 1
            if done % 25 == 0 or done == len(todo):
                elapsed = max(time.time() - started, 1e-6)
                rate = done / elapsed
                eta = (len(todo) - done) / rate if rate > 0 else 0
                print(
                    f"  {time.strftime('%H:%M:%S')}  {done}/{len(todo)}  {total_bytes / 1e6:,.1f} MB  "
                    f"{rate * 60:.0f} files/min (pauses included)  ETA {eta / 60:,.0f} min",
                    flush=True,
                )
    elapsed = time.time() - started
    print(
        f"Done in {elapsed / 60:.1f} min: {done - len(failed)} downloaded, {len(failed)} failed, {total_bytes / 1e9:.2f} GB; "
        f"rate-limit pauses: {limit.pauses} ({limit.paused_seconds / 60:.1f} min)"
    )
    if failed:
        (dest / "_failed.txt").write_text("\n".join(failed) + "\n", encoding="utf-8")
        print(f"Failed files listed in {dest / '_failed.txt'}; run the same command again to retry them.")
        sys.exit(1)


if __name__ == "__main__":
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    main()
