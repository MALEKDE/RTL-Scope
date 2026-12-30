"""Launch the real desktop build and check its renderer before publishing."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

windows = sys.platform == 'win32'
if windows:
    folder, = Path('dist/packages').glob('RTLScope-win32-x64')
    args = [str((folder / 'RTLScope.exe').resolve())]
else:
    args = ['xvfb-run', '-a', '/opt/rtl-scope/RTLScope']
env = {**os.environ, 'ELECTRON_ENABLE_LOGGING': '1'}
subprocess.run([*args, '--smoke-test'], check=True, timeout=90, env=env)
if windows:
    shutil.make_archive('dist/RTLScope-Windows-x64', 'zip', folder.parent, folder.name)
