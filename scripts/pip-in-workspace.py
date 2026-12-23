"""Run pip with workspace-friendly temporary directories.

Only needed when installing dependencies while the shell itself is confined
by the DSH workspace sandbox. On Windows, tempfile.mkdtemp creates a private
DACL that the confined child token cannot write into. Each temp directory is
still owned by this run and removed by pip after use.
"""
import os
import random
import string
import sys
import tempfile


def _workspace_mkdtemp(suffix=None, prefix=None, dir=None):
    suffix = suffix or ""
    prefix = prefix or "tmp"
    root = dir or os.getcwd()
    while True:
        name = prefix + "".join(random.choices(string.ascii_letters + string.digits, k=10))
        path = os.path.abspath(os.path.join(root, name + suffix))
        try:
            os.makedirs(path)
            return path
        except FileExistsError:
            continue


tempfile.mkdtemp = _workspace_mkdtemp

from pip._internal.cli.main import main  # noqa: E402

sys.exit(main(sys.argv[1:]))
