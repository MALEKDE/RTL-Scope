"""Launch the native distributable and check its real renderer before archiving."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

windows = sys.platform == 'win32'
folder, = Path('dist/packages').glob('RTLScope-*')
exe = folder / ('RTLScope.exe' if windows else 'RTLScope')
args = [str(exe.resolve()), '--smoke-test']
if not windows:
    args = ['xvfb-run', '-a'] + args
env = {**os.environ, 'ELECTRON_ENABLE_LOGGING': '1'}
subprocess.run(args, check=True, timeout=90, env=env)
name = 'Windows-x64' if windows else 'Linux-x64'
shutil.make_archive('dist/RTLScope-' + name, 'zip' if windows else 'gztar', folder.parent, folder.name)
