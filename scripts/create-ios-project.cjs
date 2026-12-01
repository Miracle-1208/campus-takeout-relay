const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { deflateSync } = require('node:zlib');
const root = path.resolve(__dirname, '..', 'mobile', 'ios');
const objects = {};
const id = label => createHash('sha1').update('lanlewa-ios:' + label).digest('hex').slice(0, 24).toUpperCase();
function object(label, value) { objects[id(label)] = value; return id(label); }
function save(name, value) { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, value); }
function plist(value, level = 0) {
  if (Array.isArray(value)) return '(\n' + value.map(item => '\t'.repeat(level + 1) + plist(item, level + 1) + ',').join('\n') + '\n' + '\t'.repeat(level) + ')';
  if (value && typeof value === 'object') return '{\n' + Object.entries(value).map(([key, item]) => '\t'.repeat(level + 1) + JSON.stringify(key) + ' = ' + plist(item, level + 1) + ';').join('\n') + '\n' + '\t'.repeat(level) + '}';
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

const appSources = ['Lanlewa/AppDelegate.swift', 'Lanlewa/WebViewController.swift', 'Lanlewa/UITestFixture.swift', 'Sources/LanlewaPolicy/AppPolicy.swift'];
const resources = ['Lanlewa/Assets.xcassets', 'Lanlewa/PrivacyInfo.xcprivacy'];
function file(name) {
  return object('file:' + name, {isa:'PBXFileReference', lastKnownFileType: name.endsWith('.swift') ? 'sourcecode.swift' : name.endsWith('.xcassets') ? 'folder.assetcatalog' : 'text.xml', path:name, sourceTree:'<group>'});
}
const appFiles = [...appSources, ...resources, 'Lanlewa/Info.plist'].map(file);
const testFile = file('LanlewaUITests/LanlewaUITests.swift');
const appProduct = object('product:app', {isa:'PBXFileReference', explicitFileType:'wrapper.application', path:'Lanlewa.app', sourceTree:'BUILT_PRODUCTS_DIR'});
const testProduct = object('product:tests', {isa:'PBXFileReference', explicitFileType:'wrapper.cfbundle', path:'LanlewaUITests.xctest', sourceTree:'BUILT_PRODUCTS_DIR'});
const products = object('group:products', {isa:'PBXGroup', children:[appProduct,testProduct], name:'Products', sourceTree:'<group>'});
const mainGroup = object('group:main', {isa:'PBXGroup', children:[...appFiles, testFile, products], sourceTree:'<group>'});
function phase(label, kind, names) {
  const files = names.map(name => object('build:' + label + ':' + name, {isa:'PBXBuildFile', fileRef:id('file:' + name)}));
  return object('phase:' + label, {isa:kind, buildActionMask:2147483647, files, runOnlyForDeploymentPostprocessing:0});
}
const common = {SDKROOT:'iphoneos', IPHONEOS_DEPLOYMENT_TARGET:'16.0', SWIFT_VERSION:'5.0', CLANG_ENABLE_MODULES:'YES', CODE_SIGN_STYLE:'Automatic', TARGETED_DEVICE_FAMILY:'1,2', SUPPORTED_PLATFORMS:'iphoneos iphonesimulator', ENABLE_USER_SCRIPT_SANDBOXING:'YES'};
function configs(label, settings) {
  const buildConfigurations = ['Debug','Release'].map(name => object('config:' + label + ':' + name, {isa:'XCBuildConfiguration', name,
    buildSettings:{...settings, ...name === 'Debug' ? {SWIFT_ACTIVE_COMPILATION_CONDITIONS:'DEBUG $(inherited)',SWIFT_OPTIMIZATION_LEVEL:'-Onone',DEBUG_INFORMATION_FORMAT:'dwarf'} : {SWIFT_OPTIMIZATION_LEVEL:'-O',SWIFT_COMPILATION_MODE:'wholemodule',DEBUG_INFORMATION_FORMAT:'dwarf-with-dsym'}}}));
  return object('configs:' + label, {isa:'XCConfigurationList', buildConfigurations, defaultConfigurationIsVisible:0, defaultConfigurationName:'Release'});
}
const appTarget = object('target:app', {isa:'PBXNativeTarget', name:'Lanlewa', productName:'Lanlewa', productReference:appProduct, productType:'com.apple.product-type.application', buildRules:[], dependencies:[],
  buildConfigurationList:configs('app', {...common,PRODUCT_BUNDLE_IDENTIFIER:'cn.lazyfrog.app.preview',PRODUCT_NAME:'$(TARGET_NAME)',CURRENT_PROJECT_VERSION:'1',MARKETING_VERSION:'0.1.0',INFOPLIST_FILE:'Lanlewa/Info.plist',ASSETCATALOG_COMPILER_APPICON_NAME:'AppIcon',SWIFT_EMIT_LOC_STRINGS:'YES'}),
  buildPhases:[phase('app-sources','PBXSourcesBuildPhase',appSources),phase('app-frameworks','PBXFrameworksBuildPhase',[]),phase('app-resources','PBXResourcesBuildPhase',resources)]});
const proxy = object('proxy:app', {isa:'PBXContainerItemProxy',containerPortal:id('project'),proxyType:1,remoteGlobalIDString:appTarget,remoteInfo:'Lanlewa'});
const dependency = object('dependency:app', {isa:'PBXTargetDependency',target:appTarget,targetProxy:proxy});
const testTarget = object('target:tests', {isa:'PBXNativeTarget',name:'LanlewaUITests',productName:'LanlewaUITests',productReference:testProduct,productType:'com.apple.product-type.bundle.ui-testing',buildRules:[],dependencies:[dependency],
  buildConfigurationList:configs('tests',{...common,PRODUCT_BUNDLE_IDENTIFIER:'cn.lazyfrog.app.preview.uitests',PRODUCT_NAME:'$(TARGET_NAME)',GENERATE_INFOPLIST_FILE:'YES',TEST_TARGET_NAME:'Lanlewa'}),
  buildPhases:[phase('test-sources','PBXSourcesBuildPhase',['LanlewaUITests/LanlewaUITests.swift']),phase('test-frameworks','PBXFrameworksBuildPhase',[]),phase('test-resources','PBXResourcesBuildPhase',[])]});
const project = object('project', {isa:'PBXProject',attributes:{BuildIndependentTargetsInParallel:'YES',LastUpgradeCheck:'1600',TargetAttributes:{[appTarget]:{CreatedOnToolsVersion:'16.0'},[testTarget]:{CreatedOnToolsVersion:'16.0',TestTargetID:appTarget}}},buildConfigurationList:configs('project',{}),compatibilityVersion:'Xcode 14.0',developmentRegion:'zh-Hans',hasScannedForEncodings:0,knownRegions:['zh-Hans','en','Base'],mainGroup,productRefGroup:products,projectDirPath:'',projectRoot:'',targets:[appTarget,testTarget]});
save('Lanlewa.xcodeproj/project.pbxproj','// !$*UTF8*$!\n' + plist({archiveVersion:1,classes:{},objectVersion:56,objects,rootObject:project}) + '\n');
save('Lanlewa.xcodeproj/project.xcworkspace/contents.xcworkspacedata','<?xml version="1.0" encoding="UTF-8"?><Workspace version="1.0"><FileRef location="self:"></FileRef></Workspace>\n');
const reference = (target,name,product) => `<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${target}" BuildableName="${product}" BlueprintName="${name}" ReferencedContainer="container:Lanlewa.xcodeproj"/>`;
const appRef = reference(appTarget,'Lanlewa','Lanlewa.app'), testRef = reference(testTarget,'LanlewaUITests','LanlewaUITests.xctest');
save('Lanlewa.xcodeproj/xcshareddata/xcschemes/Lanlewa.xcscheme',`<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1600" version="1.7">
<BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries>
<BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">${appRef}</BuildActionEntry>
<BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="YES">${testRef}</BuildActionEntry>
</BuildActionEntries></BuildAction>
<TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables><TestableReference skipped="NO">${testRef}</TestableReference></Testables></TestAction>
<LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0">${appRef}</BuildableProductRunnable></LaunchAction>
<ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" savedToolIdentifier="" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"><BuildableProductRunnable runnableDebuggingMode="0">${appRef}</BuildableProductRunnable></ProfileAction>
<AnalyzeAction buildConfiguration="Debug"/><ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>\n`);

async function icons() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage();
    function crc32(bytes) { let crc=0xffffffff; for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0; }
    function chunk(type,bytes) { const label=Buffer.from(type);const size=Buffer.alloc(4);size.writeUInt32BE(bytes.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([label,bytes])));return Buffer.concat([size,label,bytes,crc]); }
    async function png(size) {
      const pixels = await page.evaluate(size => {
        const canvas=document.createElement('canvas');canvas.width=canvas.height=size;const c=canvas.getContext('2d');
        c.fillStyle='#f8f5ed';c.fillRect(0,0,size,size);c.translate(size*.19,size*.23);c.scale(size*.62/48,size*.62/48);
        c.fillStyle='#b4ce96';c.strokeStyle='#37322b';c.lineWidth=2;c.lineJoin='round';c.lineCap='round';
        const shape=new Path2D('M8 20C0 1 24 1 24 16C28 0 48 4 40 21C53 47-5 48 8 20Z');c.fill(shape);c.stroke(shape);
        c.fillStyle='#37322b';for(const x of [15,33]){c.beginPath();c.arc(x,15,2,0,Math.PI*2);c.fill();}
        c.beginPath();c.moveTo(17,28);c.quadraticCurveTo(24,35,31,28);c.stroke();
        return Array.from(c.getImageData(0,0,size,size).data);
      }, size);
      const raw=Buffer.alloc(size*(size*3+1));for(let y=0;y<size;y++)for(let x=0;x<size;x++){const src=(y*size+x)*4,dst=y*(size*3+1)+1+x*3;for(let k=0;k<3;k++)raw[dst+k]=pixels[src+k];}
      const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=2;
      return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
    }
    const slots=[];
    for(const [idiom,sizes,scales] of [['iphone',[20,29,40,60],[2,3]],['ipad',[20,29,40,76],[1,2]],['ipad',[83.5],[2]],['ios-marketing',[1024],[1]]])
      for(const size of sizes)for(const scale of scales)slots.push({idiom,size:`${size}x${size}`,scale:`${scale}x`,filename:`icon-${size*scale}.png`});
    const asset='Lanlewa/Assets.xcassets/';
    save(asset+'Contents.json',JSON.stringify({info:{author:'xcode',version:1}},null,2)+'\n');
    for(const size of [...new Set(slots.map(item=>Number(item.filename.match(/icon-(\d+)/)[1])))])save(asset+'AppIcon.appiconset/icon-'+size+'.png',await png(size));
    save(asset+'AppIcon.appiconset/Contents.json',JSON.stringify({images:slots,info:{author:'xcode',version:1}},null,2)+'\n');
    save(asset+'Frog.imageset/frog.png',await png(384));
    save(asset+'Frog.imageset/Contents.json',JSON.stringify({images:[{idiom:'universal',filename:'frog.png',scale:'3x'}],info:{author:'xcode',version:1}},null,2)+'\n');
    save(asset+'Paper.colorset/Contents.json',JSON.stringify({colors:[{idiom:'universal',color:{'color-space':'srgb',components:{red:'0.972549',green:'0.960784',blue:'0.929412',alpha:'1.000'}}}],info:{author:'xcode',version:1}},null,2)+'\n');
  } finally {await browser.close();}
}
(async()=>{if(process.argv.includes('--icons'))await icons();console.log('Generated Lanlewa.xcodeproj'+(process.argv.includes('--icons')?' and opaque iOS icons.':'.'));})().catch(error=>{console.error(error);process.exitCode=1;});
