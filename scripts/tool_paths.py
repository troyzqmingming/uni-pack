"""Machine paths only; versions belong to SDK metadata and project requirements."""
import os
from pathlib import Path


def env_path(*names, base=None, suffix=''):
    for name in names:
        if name in os.environ:
            value = os.environ[name]
            if not value.strip() or not Path(value).is_absolute():
                raise RuntimeError(f'{name} must be a non-empty absolute path')
            return Path(value)
    return base / suffix if base is not None else None


def required(value, names):
    if value is None:
        raise RuntimeError(f'Missing toolchain environment variable: {names}')
    return value

TOOLS_ROOT = env_path('UNIPACK_TOOLS_DIR')
ANDROID_SDK = env_path('UNIPACK_ANDROID_SDK_ROOT', 'ANDROID_SDK_ROOT', 'ANDROID_HOME', base=TOOLS_ROOT, suffix='android-sdk')
GRADLE_HOME = env_path('UNIPACK_GRADLE_HOME', 'GRADLE_HOME', base=TOOLS_ROOT, suffix='gradle')
DCLOUD_SDK = env_path('UNIPACK_DCLOUD_ANDROID_SDK', 'UNIPACK_ANDROID_VAPOR_SDK')
