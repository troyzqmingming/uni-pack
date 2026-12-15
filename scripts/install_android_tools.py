#!/usr/bin/env python3
"""Extract local tool archives without pinning platform or Gradle versions."""
from pathlib import Path
import zipfile


def extract_archive(archive, destination):
    archive, destination = Path(archive), Path(destination)
    if not zipfile.is_zipfile(archive):
        raise RuntimeError(f'Invalid ZIP archive: {archive}')
    with zipfile.ZipFile(archive) as source:
        files = [entry for entry in source.infolist() if entry.filename and not entry.filename.startswith('__MACOSX/')]
        roots = {Path(entry.filename).parts[0] for entry in files}
        strip_root = len(roots) == 1 and all(len(Path(e.filename).parts) > 1 or e.is_dir() for e in files)
        for entry in files:
            parts = Path(entry.filename).parts
            if any(part == '..' for part in parts) or Path(entry.filename).is_absolute():
                raise RuntimeError(f'Invalid archive path: {entry.filename}')
            if strip_root:
                parts = parts[1:]
            if not parts:
                continue
            target = destination.joinpath(*parts)
            if destination.resolve() not in target.resolve().parents:
                raise RuntimeError(f'Archive path escapes destination: {entry.filename}')
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read(entry))
                if (entry.external_attr >> 16) & 0o111:
                    target.chmod(0o755)
