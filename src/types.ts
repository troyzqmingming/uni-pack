import type { ExecutionRuntime } from './runtime.js';
export type Environment = 'dev' | 'prod';
export type Framework = 'uni-app' | 'uni-app-x';
export type Values = Record<string, string | number | boolean>;
export interface Layer {
    environmentBinding?: EnvironmentBinding;
    appName?: string;
    applicationId?: string;
    appid?: string;
    dcloudAppid?: string;
    versionName?: string;
    versionCode?: number;
    icon?: string;
    signing?: string;
    vars?: Values;
    manifest?: Record<string, unknown>;
}
export interface Channel extends Layer {
    enabled: boolean;
    label?: string;
}
export interface Platform extends Layer {
    enabled: boolean;
    channels: Record<string, Channel>;
    environments?: Partial<Record<Environment, Layer>>;
    nativeProject?: string;
    scheme?: string;
    workspace?: string;
    project?: string;
    resourceDirectory?: string;
    simulator?: boolean;
}
export interface EnvironmentBinding {
    file: string;
    format: 'json' | 'yaml';
    key: string[];
    source: { file: string; format: 'json' | 'yaml' | 'module'; export?: string; key?: string[] };
    verify?: { file: string; export: string }[];
}
export interface Config extends Layer {
    schemaVersion: 1;
    project: string;
    framework: Framework;
    compilerVersion: string;
    sourceDir?: string;
    outputDir: string;
    platforms: Record<string, Platform>;
    environments: Record<Environment, Layer>;
}
export interface Signing {
    type: 'demo' | 'android' | 'ios' | 'harmony';
    storeFile?: string;
    alias?: string;
    storePasswordEnv?: string;
    keyPasswordEnv?: string;
    teamId?: string;
    identity?: string;
    provisioningProfile?: string;
    exportMethod?: string;
    profile?: string;
    certificate?: string;
    keyPassword?: never;
}
export interface Local {
    signing?: Record<string, Signing>;
}
export interface Selection {
    platform?: string;
    channel?: string;
    env?: string;
    all?: boolean;
}
export interface Target extends Layer {
    businessEnvironment?: string;
    platform: string;
    channel: string;
    env: Environment;
    appName: string;
    versionName: string;
    versionCode: number;
    vars: Values;
    platformConfig: Platform;
}
export interface Context {
    root: string;
    config: Config;
    local: Local;
    secrets?: Record<string, string>;
    runtime?: ExecutionRuntime;
}
export interface Artifact {
    file: string;
    kind: string;
    signing: string;
    verified: Record<string, unknown>;
}
export interface BuildOptions {
    overwrite?: boolean;
    offlineDeps?: boolean;
    keepWork?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
    heartbeatMs?: number;
}
/** Metadata read from a Harmony HAP, validated before publication. */
export interface HarmonyModuleMetadata {
    app: {
        bundleName: string;
        versionName: string;
        versionCode: number;
        debug?: boolean;
    };
    module?: {
        mainElement?: string;
    };
}
