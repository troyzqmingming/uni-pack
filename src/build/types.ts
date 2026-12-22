import type { EnvironmentPlan, EnvironmentVerification } from '../environment.js';
import type { CommandRecord } from '../runtime.js';
import type { Environment } from '../types.js';
export type BuildStatus = 'preflight' | 'running' | 'success' | 'failed' | 'cancelled';
export type TargetStatus = 'not-executed' | 'running' | 'success' | 'failed' | 'cancelled';
export interface BuildProvenance {
    source: {
        revision: string | null;
        dirty: boolean | null;
    };
    host: {
        node: string;
        platform: NodeJS.Platform;
        arch: string;
    };
    toolchain: {
        compilerVersion: string;
        paths: Record<string, string>;
        executableSHA256: Record<string, string>;
        androidNative?: {
            templateRoot: string;
            module: string;
            compileSdk?: number;
            javaVersion?: number;
            gradleVersion?: string;
            runtimeFiles: string[];
            templateSHA256: Record<string, string>;
        };
    };
}
export interface TargetBuildReport {
    platform: string;
    channel: string;
    env: Environment;
    businessEnvironment?: string;
    environmentBinding?: EnvironmentPlan;
    environmentVerification?: EnvironmentVerification;
    status: TargetStatus;
    commands: CommandRecord[];
    phase?: string;
    startedAt?: string;
    finishedAt?: string;
    elapsedMs?: number;
    logFile?: string;
    workspace?: string;
    stagedSourceSHA256?: string;
    output?: string;
    work?: string;
}
export interface BuildReport {
    tool: 'uni-pack';
    toolVersion: string;
    id: string;
    reportFile: string;
    startedAt: string;
    buildTime: string;
    timeZone: 'Asia/Shanghai';
    status: BuildStatus;
    targets: TargetBuildReport[];
    provenance?: BuildProvenance;
    finishedAt?: string;
    elapsedMs?: number;
    error?: string;
    failedWork?: string;
}
export interface PublishedFile {
    path: string;
    sha256: string;
    bytes: number;
}
export interface PublishedArtifact {
    name: string;
    kind: string;
    signing: string;
    verified: Record<string, unknown>;
    files: PublishedFile[];
}
export interface ArtifactBuildReport {
    tool: 'uni-pack';
    toolVersion: string;
    status: 'success';
    createdAt: string;
    buildTime: string;
    timeZone: 'Asia/Shanghai';
    project: string;
    framework: string;
    compilerVersion: string;
    platform: string;
    channel: string;
    env: Environment;
    businessEnvironment?: string;
    environmentBinding?: EnvironmentPlan;
    environmentVerification?: EnvironmentVerification;
    applicationId?: string;
    appid?: string;
    appName: string;
    versionName: string;
    versionCode: number;
    configHash: string;
    stagedSourceSHA256: string;
    provenance: BuildProvenance;
    commands: CommandRecord[];
    artifacts: PublishedArtifact[];
}
