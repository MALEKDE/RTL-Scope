"""Stage a root-owned Debian package without changing permissions on the build host."""
import json
import shutil
import subprocess
from pathlib import Path

version = json.loads(Path('package.json').read_text())['version']
source, = Path('dist/packages').glob('RTLScope-linux-x64')
root = Path('dist/debian')
if root.exists():
    shutil.rmtree(root)
install = root / 'opt/rtl-scope'
shutil.copytree(source, install, symlinks=True)
# Electron's archive can contain owner-only modes. Normalize the installed
# tree for ordinary desktop users before dpkg changes its owner to root.
for entry in [install, *install.rglob('*')]:
    if entry.is_symlink():
        continue
    executable = entry.is_dir() or entry.stat().st_mode & 0o111
    entry.chmod(0o755 if executable else 0o644)
# Chromium requires this helper when the host restricts unprivileged user namespaces.
# dpkg-deb sets ownership in the archive, never on the developer's local executable.
(install / 'chrome-sandbox').chmod(0o4755)
(root / 'DEBIAN').mkdir()
(root / 'DEBIAN/control').write_text(f"""Package: rtl-scope
Version: {version}
Architecture: amd64
Maintainer: MALEKDE <MALEKDE@users.noreply.github.com>
Depends: iverilog, libgtk-3-0, libnss3, libasound2, libgbm1, libxss1, libxtst6, libxkbcommon0, libx11-xcb1, libdrm2, libcups2, libnotify4
Section: electronics
Priority: optional
Homepage: https://github.com/MALEKDE/RTL-Scope
Description: Local Verilog hierarchy, signal tracing and waveform viewer
""")
applications = root / 'usr/share/applications'
applications.mkdir(parents=True)
(applications / 'rtl-scope.desktop').write_text("""[Desktop Entry]
Name=RTL Scope
Type=Application
Exec=/opt/rtl-scope/RTLScope
Icon=/opt/rtl-scope/resources/app/Assets/AppIcon.png
Terminal=false
Categories=Development;Electronics;
""")
subprocess.run(['dpkg-deb', '--root-owner-group', '-Zgzip', '--build', str(root),
                'dist/RTLScope-Linux-x64.deb'], check=True)
