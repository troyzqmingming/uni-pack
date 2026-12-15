#!/usr/bin/env python3
"""Set up environment-selected SDK/Gradle archives and sdkmanager packages."""
import os
import argparse
import shlex
import subprocess
from install_android_tools import extract_archive
from install_uniappx_sdk import install_sdk
from tool_paths import ANDROID_SDK, GRADLE_HOME, env_path, required


def setup():
    android = required(ANDROID_SDK, 'UNIPACK_ANDROID_SDK_ROOT or UNIPACK_TOOLS_DIR')
    gradle = required(GRADLE_HOME, 'UNIPACK_GRADLE_HOME or UNIPACK_TOOLS_DIR')
    archives = [
        (env_path('UNIPACK_ANDROID_COMMANDLINE_TOOLS_ARCHIVE'), android / 'cmdline-tools/latest'),
        (env_path('UNIPACK_GRADLE_ARCHIVE'), gradle),
    ]
    for archive, destination in archives:
        if archive:
            extract_archive(archive, destination)
            print('Installed archive:', destination)
    install_sdk()
    packages = shlex.split(os.environ.get('UNIPACK_ANDROID_PACKAGES', ''))
    if packages:
        sdkmanager = env_path('UNIPACK_ANDROID_SDKMANAGER', base=android, suffix='cmdline-tools/latest/bin/sdkmanager')
        java = env_path('UNIPACK_JAVA_HOME', 'JAVA_HOME')
        env = dict(os.environ)
        if java:
            env['JAVA_HOME'] = str(java)
        subprocess.run([str(sdkmanager), f'--sdk_root={android}', *packages], env=env, check=True)
    if not (gradle / 'bin/gradle').is_file():
        raise RuntimeError('Gradle is not installed; set UNIPACK_GRADLE_ARCHIVE or install the configured Gradle directory')
    print('Toolchain setup finished. In your project run: uni-pack doctor --platform android')


if __name__ == '__main__':
    argparse.ArgumentParser(description=__doc__ + ' Configure UNIPACK_*_ARCHIVE and UNIPACK_ANDROID_PACKAGES as needed; see GUIDE.md.').parse_args()
    setup()
