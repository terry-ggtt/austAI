"""Cross-platform interprocess locks for collector workers sharing one state directory."""
from contextlib import contextmanager
from pathlib import Path
import os


@contextmanager
def source_lock(root, source_id):
    """Hold the OS lock for source_id under root, raising FileExistsError on contention.

    The file is kept so every worker opens the same inode; the OS releases the lock when
    the owning handle closes, including after a crash.
    """
    folder = Path(root) / '.locks'
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / (source_id + '.lock')).open('a+b') as stream:
        if os.name == 'nt':
            from msvcrt import locking, LK_NBLCK

            stream.seek(0)
            try:
                locking(stream.fileno(), LK_NBLCK, 1)
            except OSError as exc:
                raise FileExistsError('Source is already running') from exc
        else:
            from fcntl import flock, LOCK_EX, LOCK_NB

            try:
                flock(stream.fileno(), LOCK_EX | LOCK_NB)
            except BlockingIOError as exc:
                raise FileExistsError('Source is already running') from exc
        yield
