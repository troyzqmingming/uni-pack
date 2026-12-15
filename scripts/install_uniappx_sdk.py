#!/usr/bin/env python3
"""Install a complete official SDK ZIP supplied by the machine environment."""
from install_android_tools import extract_archive
from tool_paths import DCLOUD_SDK, env_path, required


def install_sdk():
    archive = env_path('UNIPACK_DCLOUD_ANDROID_ARCHIVE')
    if archive is None:
        return
    destination = required(DCLOUD_SDK, 'UNIPACK_DCLOUD_ANDROID_SDK')
    extract_archive(archive, destination)
    for directory in ['SDK/libs', 'plugins', 'xvnativeproject']:
        if not (destination / directory).is_dir():
            raise RuntimeError(f'Incomplete SDK archive: missing {directory}')
    print('Installed complete DCloud SDK:', destination)


if __name__ == '__main__':
    install_sdk()
