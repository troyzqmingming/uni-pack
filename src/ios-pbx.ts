import crypto from 'node:crypto';

// OpenStep property lists use quoted strings for all user-controlled values.
type Value = string | number | Value[] | { [key: string]: Value };
const encode = (value: Value): string => Array.isArray(value) ? `(${value.map(encode).join(',')})`
    : typeof value === 'object' ? `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)} = ${encode(v)};`).join('\n')}}`
    : JSON.stringify(value);
export interface IOSProjectSpec {
    sources: string[];
    headers?: string[];
    resources: string[];
    libraries: { path: string; embed: boolean }[];
    settings?: Record<string, string | string[]>;
    framework?: boolean;
}
export function projectFiles(spec: IOSProjectSpec): Record<string, string> {
    const name = spec.framework ? 'DCloudUTSExtAPI' : 'UniPack';
    const objects: Record<string, Value> = {};
    const add = (key: string, value: Value) => { const id = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24).toUpperCase(); objects[id] = value; return id; };
    const ref = (file: string, type: string, tree = '<group>') => add('file:' + file, { isa: 'PBXFileReference', path: file, lastKnownFileType: type, sourceTree: tree });
    const build = (id: string, extra: Record<string, Value> = {}) => add('build:' + id + JSON.stringify(extra), { isa: 'PBXBuildFile', fileRef: id, ...extra });
    const sources = spec.sources.map(f => build(ref(f, f.endsWith('.swift') ? 'sourcecode.swift' : f.endsWith('.mm') ? 'sourcecode.cpp.objcpp' : 'sourcecode.c.objc')));
    const headers = (spec.headers || []).map(f => build(ref(f, 'sourcecode.c.h'), { settings: { ATTRIBUTES: ['Public'] } }));
    const resources = spec.resources.map(f => build(ref(f, f.endsWith('.json') ? 'text.json' : f.endsWith('.xcprivacy') ? 'text.xml' : 'folder')));
    const libs = spec.libraries.map(f => ({ ...f, id: ref(f.path, f.path.endsWith('.xcframework') ? 'wrapper.xcframework' : 'wrapper.framework') }));
    const phase = (type: string, files: string[], extra: Record<string, Value> = {}) => add(type, { isa: type, buildActionMask: 2147483647, files, runOnlyForDeploymentPostprocessing: 0, ...extra });
    const phases = [phase('PBXHeadersBuildPhase', headers), phase('PBXSourcesBuildPhase', sources), phase('PBXFrameworksBuildPhase', libs.map(f => build(f.id))), phase('PBXResourcesBuildPhase', resources)];
    if (!spec.framework) phases.push(phase('PBXCopyFilesBuildPhase', libs.filter(f => f.embed).map(f => build(f.id, { settings: { ATTRIBUTES: ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] } })), { dstPath: '', dstSubfolderSpec: 10, name: 'Embed Frameworks' }));
    const product = ref(name + (spec.framework ? '.framework' : '.app'), spec.framework ? 'wrapper.framework' : 'wrapper.application', 'BUILT_PRODUCTS_DIR');
    const group = add('group', { isa: 'PBXGroup', children: Object.keys(objects).filter(id => (objects[id] as Record<string, Value>).isa === 'PBXFileReference'), sourceTree: '<group>' });
    const base: Record<string, Value> = {
        SDKROOT: 'iphoneos', IPHONEOS_DEPLOYMENT_TARGET: '15.0', SWIFT_VERSION: '5.0', CLANG_ENABLE_MODULES: 'YES', CLANG_ENABLE_OBJC_ARC: 'YES',
        PRODUCT_NAME: name, PRODUCT_BUNDLE_IDENTIFIER: spec.framework ? 'org.uni-pack.extapi' : '$(UNIPACK_BUNDLE_ID)',
        GENERATE_INFOPLIST_FILE: 'YES', TARGETED_DEVICE_FAMILY: '1,2', ENABLE_USER_SCRIPT_SANDBOXING: 'YES',
        LD_RUNPATH_SEARCH_PATHS: ['$(inherited)', '@executable_path/Frameworks', '@loader_path/Frameworks'],
        OTHER_LDFLAGS: ['$(inherited)', '-ObjC'], ...spec.settings,
    };
    if (spec.framework) Object.assign(base, { DEFINES_MODULE: 'YES', BUILD_LIBRARY_FOR_DISTRIBUTION: 'YES', SKIP_INSTALL: 'YES', ENABLE_MODULE_VERIFIER: 'NO', DYLIB_INSTALL_NAME_BASE: '@rpath' });
    else Object.assign(base, { INFOPLIST_FILE: 'App/Info.plist', ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon' });
    const configs = ['Debug', 'Release'].map(configuration => add('config:' + configuration, { isa: 'XCBuildConfiguration', name: configuration, buildSettings: { ...base, SWIFT_OPTIMIZATION_LEVEL: configuration === 'Debug' ? '-Onone' : '-O' } }));
    const list = add('configs', { isa: 'XCConfigurationList', buildConfigurations: configs, defaultConfigurationName: 'Release', defaultConfigurationIsVisible: 0 });
    const target = add('target', { isa: 'PBXNativeTarget', name, productName: name, productReference: product, productType: spec.framework ? 'com.apple.product-type.framework' : 'com.apple.product-type.application', buildConfigurationList: list, buildPhases: phases, buildRules: [], dependencies: [] });
    const root = add('project', { isa: 'PBXProject', buildConfigurationList: list, compatibilityVersion: 'Xcode 14.0', developmentRegion: 'en', knownRegions: ['en', 'Base'], mainGroup: group, projectDirPath: '', projectRoot: '', targets: [target], attributes: { LastUpgradeCheck: '1500' } });
    return {
        [`${name}.xcodeproj/project.pbxproj`]: '// !$*UTF8*$!\n' + encode({ archiveVersion: 1, classes: {}, objectVersion: 56, objects, rootObject: root }) + '\n',
        [`${name}.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`]: `<?xml version="1.0" encoding="UTF-8"?><Scheme version="1.3"><BuildAction buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${target}" BuildableName="${name}${spec.framework ? '.framework' : '.app'}" BlueprintName="${name}" ReferencedContainer="container:${name}.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction><LaunchAction buildConfiguration="Debug"/><ProfileAction buildConfiguration="Release"/><AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/></Scheme>\n`,
    };
}
