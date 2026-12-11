import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ActivityIndicator,Alert,AppState,Image,Linking,Modal,PermissionsAndroid,Platform,Pressable,StatusBar,StyleSheet,Text,View,useColorScheme} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as SecureStore from 'expo-secure-store';
import {CryptoDigestAlgorithm,digestStringAsync,randomUUID} from 'expo-crypto';
import * as Device from 'expo-device';
import * as Application from 'expo-application';
import {requireOptionalNativeModule} from 'expo';
import {availableUpdate,downloadPage,fetchRelease,releaseEnabled,type MobileUpdate,type ReleaseIdentity} from './update.mjs';
import chatHtml from './.generated/chat.mjs';
import {WebView} from 'react-native-webview';
import {navigation,pairingAddress,savedPairing,downloadMessage,shareCacheName,connectionScreen,LOCAL_ORIGIN,type Pairing,type ConnectionStatus} from './connection.mjs';
import {pairedDownloads,type SaveResult} from './paired-file';
import {MOBILE_PACKET_BYTES} from '../src/mobile-channel';
import {MOBILE_SMALL_FILE_MESSAGE_BYTES,PAIRED_BRIDGE_PREFIX,PAIRED_CHUNK_BYTES} from '../src/paired-transfer-contract';
import {localNetworkAccess} from './local-network.mjs';
import {htmlPreviewView,nativeHtmlSupported,type HtmlViewHandle} from './html-preview';

const storageKey='homer.mobile-pairing';
const cancelKey='homer.mobile-cancel';
const appearanceKey='homer.mobile-appearance';
type Preference='light'|'dark'|'system';
const isPreference=(value:unknown):value is Preference=>value==='light'||value==='dark'||value==='system';
type AppearanceReceipt={document:string;request:number;failed?:true};
const source={html:chatHtml,baseUrl:LOCAL_ORIGIN+'/'};
const updateKey=()=>`homer.mobile-update-dismissed.stable.${Platform.OS}`;
let startupUpdate:Promise<MobileUpdate|null>|undefined;
async function checkForUpdate():Promise<MobileUpdate|null>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const local:ReleaseIdentity={platform:Platform.OS,channel:process.env.EXPO_PUBLIC_HOMER_RELEASE_CHANNEL,development:__DEV__,applicationId:Application.applicationId,version:Application.nativeApplicationVersion,build:Application.nativeBuildVersion};
  if(local.channel!=='stable'||local.development||local.applicationId!=='com.homer.mobile'||!['android','ios'].includes(local.platform))return null;
  if(Platform.OS==='ios'){
   const metadata=await Promise.race([
    Promise.all([Application.getAppleStoreEnvironmentAsync(),requireOptionalNativeModule<{current:()=>Promise<string|null>}>('HomerStorefront')?.current()]),
    new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('storefront_timeout')),5000);}),
   ]);
   local.storeEnvironment=metadata[0];local.storefront=metadata[1];local.osVersion=String(Platform.Version);
  }else{local.apiLevel=Number(Platform.Version);local.abis=Device.supportedCpuArchitectures;}
  if(!releaseEnabled(local))return null;
  const dismissed=await SecureStore.getItemAsync(updateKey());
  return availableUpdate(await fetchRelease(local.platform),local,dismissed);
 }catch{return null;}finally{clearTimeout(timer);}
}
export default function App(){
 const [preference,setPreference]=useState<Preference>();
 useEffect(()=>{
  let active=true;
  void SecureStore.getItemAsync(appearanceKey).then<Preference,Preference>(value=>isPreference(value)?value:'system',()=>'system')
   .then(value=>{if(active)setPreference(value);});
  return()=>{active=false;};
 },[]);
 return <SafeAreaProvider>{preference&&<Client initialPreference={preference}/>}</SafeAreaProvider>;
}
function Client({initialPreference}:{initialPreference:Preference}){
 const system=useColorScheme();
 const [{preference,receipt},confirmAppearance]=useState<{preference:Preference;receipt?:AppearanceReceipt}>({preference:initialPreference});
 const theme=preference==='system'?(system==='dark'?'dark':'light'):preference;
 const colors=palettes[theme],styles=appearanceStyles[theme];
 const [appearanceApplied,setAppearanceApplied]=useState(false);
 const HtmlView=htmlPreviewView();
 const [html,setHtml]=useState<{session:string;title:string;office?:string}>();
 const [htmlError,setHtmlError]=useState(false);
 const htmlView=useRef<HtmlViewHandle>(null),htmlOwner=useRef<string|undefined>(undefined);
 function closeHtml(){
  const session=htmlOwner.current;
  if(!session)return;
  htmlOwner.current=undefined;setHtml(undefined);
  web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-html-closed",{detail:'+JSON.stringify(session)+'}));true;');
 }
 const documentId=useRef<string|undefined>(undefined),webUrl=useRef(source.baseUrl),appearanceSaving=useRef(false);
 const [uri]=useState(LOCAL_ORIGIN+'/'),[loading,setLoading]=useState(true),[webFailed,setWebFailed]=useState(false),[scanning,setScanning]=useState(false),[scanError,setScanError]=useState(false),[error,setError]=useState(''),[page,setPage]=useState(0);
 const [status,setStatus]=useState<ConnectionStatus>('restoring'),[wasConnected,setWasConnected]=useState(false),[canRestore,setCanRestore]=useState(false);
 const [update,setUpdate]=useState<MobileUpdate|null>(null),[openError,setOpenError]=useState(false),[updateBusy,setUpdateBusy]=useState(false),[pickerBusy,setPickerBusy]=useState(false);
 const [fileSave]=useState(()=>requireOptionalNativeModule<{save:(uri:string,mime:string)=>Promise<SaveResult>}>('HomerFileSave'));
 const [downloads]=useState(()=>pairedDownloads(fileSave?(uri,mime)=>fileSave.save(uri,mime):undefined,setUpdateBusy));
 const [permission,requestPermission,getPermission]=useCameraPermissions();
 const requestingCamera=useRef(false);
 const isIOS=Platform.OS==='ios',cameraSettings=isIOS||permission?.canAskAgain===false;
 const web=useRef<WebView<object>>(null),scanLock=useRef(false),active=useRef(true),binding=useRef<Pairing|undefined>(undefined),savedBinding=useRef<Pairing|undefined>(undefined),replacing=useRef(false),saving=useRef(false),saveFailed=useRef(false),cancelRequested=useRef(false),cancelPreparing=useRef(false),cancelFinishing=useRef(false),cancelTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),initialSave=useRef<Promise<boolean>|undefined>(undefined),statusDuringSave=useRef<ConnectionStatus>('active'),bindingReady=useRef(false),loaded=useRef(false),nonce=useRef(randomUUID()),writes=useRef(Promise.resolve());
 const updateVisible=!!update&&!scanning&&!updateBusy&&!pickerBusy&&!['restoring','pending','saving','save-error','cancelling','cancel-error','cancel-approved','cancel-manual'].includes(status)&&!replacing.current;
 const updateSnapshot=updateVisible?{version:update!.version,openError}:null;
 const snapshot=useRef(updateSnapshot);snapshot.current=updateSnapshot;
 function beginWebLoad(url:string,loading:boolean){
  const previous=webUrl.current;
  webUrl.current=url;
  // Android also reports completed in-page anchor jumps as load starts,
  // without a corresponding load end. Keep the current document and connection.
  if(Platform.OS==='android'&&loaded.current&&!loading&&url!==previous&&url.split('#')[0]===previous.split('#')[0])return;
  downloads.cancel();closeHtml();loaded.current=false;documentId.current=randomUUID();setAppearanceApplied(false);setPickerBusy(false);setLoading(true);setWebFailed(false);
 }
 function endWebLoad(url:string){
  webUrl.current=url;
  documentId.current??=randomUUID();loaded.current=true;setLoading(false);syncAppearance();connect();
 }
 function syncAppearance(result?:AppearanceReceipt){
  if(!loaded.current||!documentId.current)return;
  const detail={appearance:{preference,theme},document:documentId.current,...(result?.document===documentId.current?{request:result.request,failed:result.failed}:{})};
  web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-mobile-appearance",{detail:'+JSON.stringify(detail)+'}));true;');
 }
 useLayoutEffect(()=>{syncAppearance(receipt);},[preference,theme,receipt]);
 async function saveAppearance(next:Preference,result:AppearanceReceipt){
  if(appearanceSaving.current){syncAppearance({...result,failed:true});return;}
  appearanceSaving.current=true;
  try{
   await SecureStore.setItemAsync(appearanceKey,next);
   if(active.current)confirmAppearance({preference:next,receipt:result});
  }catch{
   if(active.current)confirmAppearance(current=>({...current,receipt:{...result,failed:true}}));
  }finally{appearanceSaving.current=false;}
 }
 function syncUpdate(){if(loaded.current)web.current?.injectJavaScript('window.__homerMobileNonce='+JSON.stringify(nonce.current)+';window.__homerHtmlPreview='+JSON.stringify(!!HtmlView&&nativeHtmlSupported())+';window.__homerOfficePreview='+JSON.stringify(!!HtmlView)+';window.__homerMobileUpdate='+JSON.stringify(snapshot.current)+';window.dispatchEvent(new Event("homer-mobile-update"));true;');}
 function connect(){if(!loaded.current||!bindingReady.current)return;web.current?.injectJavaScript('window.__homerMobileNonce='+JSON.stringify(nonce.current)+';window.dispatchEvent(new CustomEvent("homer-mobile-connect",{detail:'+JSON.stringify(binding.current?.invitation?{...binding.current,deviceName:Device.deviceName}:binding.current??null)+'}));true;');syncUpdate();}
 async function dismissUpdate(){
  if(!updateVisible||!update)return;const dismissed=update;setUpdate(null);startupUpdate=Promise.resolve(null);
  try{await SecureStore.setItemAsync(updateKey(),dismissed.identifier);}catch{/* This launch stays dismissed; a failed write cannot promise cross-launch deduplication. */}
 }
 async function openUpdate(){if(!updateVisible)return;try{await Linking.openURL(update?.downloadUrl??downloadPage);if(active.current)setOpenError(false);}catch{if(active.current)setOpenError(true);}}
 useEffect(()=>{syncUpdate();},[updateVisible,update?.version,openError]);
 function restorePrevious(){
  if(saving.current||!savedBinding.current)return;
  if(cancelTimer.current)clearTimeout(cancelTimer.current);cancelTimer.current=undefined;cancelRequested.current=false;
  binding.current=savedBinding.current;replacing.current=false;saveFailed.current=false;initialSave.current=undefined;setCanRestore(false);nonce.current=randomUUID();setError('');setStatus('connecting');connect();
 }
 async function finishCancellation(){
  if(cancelFinishing.current)return;cancelFinishing.current=true;const attempt=nonce.current;
  try{await SecureStore.deleteItemAsync(cancelKey);if(active.current&&attempt===nonce.current)restorePrevious();}
  catch{if(active.current&&attempt===nonce.current)setStatus('cancel-error');}
  finally{cancelFinishing.current=false;}
 }
 async function cancelReplacement(){
  if(saving.current||cancelPreparing.current||!savedBinding.current)return;
  if(['denied','invitation-expired','approval-timeout'].includes(status)){restorePrevious();return;}
  if(!binding.current?.credential){
   cancelRequested.current=true;setStatus('cancel-manual');return;
  }
  cancelRequested.current=true;setStatus('cancelling');
  const attempt=nonce.current;cancelPreparing.current=true;
  try{await SecureStore.setItemAsync(cancelKey,JSON.stringify(binding.current));}
  catch{if(active.current&&attempt===nonce.current)setStatus('cancel-error');return;}
  finally{cancelPreparing.current=false;}
  if(!active.current||attempt!==nonce.current||!cancelRequested.current)return;
  if(cancelTimer.current)clearTimeout(cancelTimer.current);
  cancelTimer.current=setTimeout(()=>{if(active.current&&attempt===nonce.current&&cancelRequested.current)setStatus('cancel-error');},18000);
  web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-mobile-cancel"));true;');
 }
 async function saveApproved(retry=false){
  if(saving.current)return;
  const next=binding.current,attempt=nonce.current;if(!next?.credential){saveFailed.current=true;setStatus('save-error');return;}
  saving.current=true;setStatus('saving');
  try{
   if(!retry&&initialSave.current){if(!await initialSave.current)throw Error('save_failed');}
   else{const write=writes.current.then(()=>SecureStore.setItemAsync(storageKey,JSON.stringify(next)));writes.current=write.catch(()=>{});await write;}
   if(active.current&&attempt===nonce.current){savedBinding.current=next;replacing.current=false;saveFailed.current=false;initialSave.current=undefined;setCanRestore(false);setStatus(statusDuringSave.current);setWasConnected(true);}
  }catch{if(active.current&&attempt===nonce.current){saveFailed.current=true;setStatus('save-error');}}finally{saving.current=false;}
 }
 function openPrivacy(){void Linking.openURL('https://super-tree.com/homer/privacy').catch(()=>Alert.alert('无法打开隐私政策','请检查网络后重试。'));}
 async function openCameraSettings(){
  try{await Linking.openSettings();}
  catch{if(active.current)Alert.alert('无法打开设置','请在系统设置中找到 Homer，检查相机权限。');}
 }
 const confirmedLink=useRef<{ticket:string;digest:string;document:string;expires:number}|undefined>(undefined);
 async function message(data:string,url:string,isMainFrame?:boolean){
  if(data.startsWith(PAIRED_BRIDGE_PREFIX)){
   if(isMainFrame!==true||data.length>MOBILE_SMALL_FILE_MESSAGE_BYTES||
     navigation(url,LOCAL_ORIGIN)!=='internal'||!loaded.current||!documentId.current)return;
   const document=documentId.current,attempt=nonce.current;
   const current=()=>active.current&&loaded.current&&documentId.current===document&&nonce.current===attempt;
   try{
    const item=JSON.parse(data.slice(PAIRED_BRIDGE_PREFIX.length));
    if(item.action!=='small'&&data.length>Math.ceil(PAIRED_CHUNK_BYTES/3)*4+1024||
       item.nonce!==attempt||item.action!=='hello'&&item.document!==document)return;
    const ack=(ok:boolean)=>{if(current())web.current?.injectJavaScript(
     'window.dispatchEvent(new CustomEvent("homer-paired-file",{detail:'+JSON.stringify({
      action:item.action,id:item.id,document,nonce:attempt,ok,...(item.action==='hello'?{save:!!fileSave}:{})
     })+'}));true;'
    );};
    if(item.action==='hello')ack(true);
    else if(item.action==='small'&&status!=='active')ack(false);
    else await handleFile(item,current,ack);
   }catch{/* Ignore malformed bridge messages. */}
   return;
  }
  try{
   const htmlResult=data.startsWith('{"type":"html-result",');
   if(data.length>(htmlResult?MOBILE_PACKET_BYTES+1024:12*1024*1024)||navigation(url,LOCAL_ORIGIN)!=='internal'||htmlResult&&isMainFrame!==true)return;
   const item=JSON.parse(data);
   // The local module can become ready after WKWebView's load-end event.
   if(item.type==='ready'){connect();return;}
   if(item.type==='appearance-ready'){syncAppearance();return;}
   if(item.type==='appearance-applied'||item.type==='appearance-save'){
    if(!loaded.current||!documentId.current||item.document!==documentId.current)return;
    if(item.type==='appearance-applied')setAppearanceApplied(true);
    else if(isPreference(item.preference)&&Number.isSafeInteger(item.request)&&item.request>0)
     void saveAppearance(item.preference,{document:item.document,request:item.request});
    return;
   }
   if(item.nonce!==nonce.current)return;
   if(typeof item.type==='string'&&item.type.startsWith('html-')){
    if(isMainFrame!==true||!loaded.current||!HtmlView||typeof item.session!=='string'||! /^[a-f0-9-]{36}$/.test(item.session))return;
    if(item.type==='html-open'&&status==='active'&&typeof item.title==='string'){
     const office=item.office;
     let officeConfig:string|undefined;
     if(office===undefined){
      if(!nativeHtmlSupported())return;
     }else{
      if(!office||typeof office!=='object')return;
      const {review,...reader}=office;
      if(!['docx','xlsx','pptx'].includes(reader.format)||typeof reader.annotations!=='boolean'||
       JSON.stringify(reader).length>24000||review!==undefined&&(!review||typeof review.comment!=='string'||
        review.comment.length>16000||!Number.isInteger(review.number)||review.number<1||review.number>20))return;
      officeConfig=JSON.stringify({...reader,review:review&&{comment:review.comment,number:review.number}});
     }
     closeHtml();htmlOwner.current=item.session;setHtmlError(false);
     setHtml({session:item.session,title:item.title.slice(0,255),office:officeConfig});
    }else if(item.session===htmlOwner.current){
     if(item.type==='html-close')closeHtml();
     else if(item.type==='html-result'&&Number.isSafeInteger(item.id))
      await htmlView.current?.complete(item.id,typeof item.mime==='string'?item.mime:null,typeof item.data==='string'?item.data:null);
    }
    return;
   }
   if(item.type==='elicitation-link'){
    const document=documentId.current,attempt=nonce.current;
    if(!loaded.current||!document||typeof item.ticket!=='string'||! /^[a-f0-9-]{36}$/.test(item.ticket))return;
    const current=()=>active.current&&loaded.current&&document===documentId.current&&attempt===nonce.current;
    const result=(value:boolean)=>{if(current())web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-elicitation-link",{detail:'+JSON.stringify({action:item.action,ticket:item.ticket,value})+'}));true;');};
    if(typeof item.address!=='string'||item.address.length>8192||!/^https?:\/\//i.test(item.address))return;
    const address=new URL(item.address);
    if(!['http:','https:'].includes(address.protocol)||address.username||address.password)return;
    const digest=await digestStringAsync(CryptoDigestAlgorithm.SHA256,address.href);
    if(!current())return;
    if(item.action==='confirm'){
     Alert.alert('在系统浏览器打开链接？',item.address,[
      {text:'取消',style:'cancel',onPress:()=>result(false)},
      {text:'打开浏览器',onPress:()=>{if(current()){confirmedLink.current={ticket:item.ticket,digest,document,expires:Date.now()+30000};result(true);}}}
     ],{cancelable:true,onDismiss:()=>result(false)});
    }else if(item.action==='open'){
     const target=confirmedLink.current;
     if(!target||target.ticket!==item.ticket||target.document!==document||target.digest!==digest||Date.now()>target.expires)return;
     confirmedLink.current=undefined;
     try{await Linking.openURL(address.href);result(true);}catch{result(false);}
    }
    return;
   }
   if(item.type==='update-busy'&&typeof item.busy==='boolean'){setPickerBusy(item.busy);return;}
   if(item.type==='update-dismiss'){void dismissUpdate();return;}
   if(item.type==='update-open'){void openUpdate();return;}
   if(item.type==='open-scanner'&&connectionScreen(status,wasConnected)==='chat'){void beginScan();return;}
   if(item.type==='open-privacy'&&connectionScreen(status,wasConnected)==='chat'){openPrivacy();return;}
   if(item.type==='cancel-result'&&cancelRequested.current){
    if(cancelTimer.current)clearTimeout(cancelTimer.current);cancelTimer.current=undefined;
    if(item.result==='cancelled'||item.result==='absent')void finishCancellation();
    else if(item.result==='approved')setStatus('cancel-approved');
    else setStatus('cancel-error');
    return;
   }
   if(item.type==='credential'&&binding.current&&item.routeId===binding.current.routeId){
    const next=savedPairing(JSON.stringify({signalOrigin:binding.current.signalOrigin,routeId:item.routeId,credential:item.credential}));binding.current=next;
    if(!replacing.current){const attempt=nonce.current;const write=writes.current.then(async()=>{if(binding.current!==next)return false;await SecureStore.setItemAsync(storageKey,JSON.stringify(next));if(active.current&&attempt===nonce.current)savedBinding.current=next;return true;});initialSave.current=write.catch(()=>false);writes.current=initialSave.current.then(()=>{});await initialSave.current;}return;
   }
   if(item.type==='connection-status'){
    const codes:ConnectionStatus[]=['scan','connecting','pending','active','denied','version','unavailable','invitation-expired','approval-timeout','pairing-busy'];
    if(!bindingReady.current||!codes.includes(item.code))return;
    if(item.code!=='active'){downloads.cancel();closeHtml();}
    if(cancelRequested.current)return;
    if(saving.current||saveFailed.current){statusDuringSave.current=item.code;return;}
    if(item.code==='active'&&(replacing.current||savedBinding.current!==binding.current)){statusDuringSave.current='active';void saveApproved();return;}
    else{setStatus(item.code);if(item.code==='active')setWasConnected(true);}return;
   }
   if(item.type==='share-file'){
    const input=downloadMessage(data,LOCAL_ORIGIN,url);
    const document=documentId.current,attempt=nonce.current;
    const current=()=>active.current&&loaded.current&&documentId.current===document&&nonce.current===attempt;
    const id=randomUUID();
    const filename=new Blob([input.filename]).size<=255?input.filename:shareCacheName(input.filename,id);
    await handleFile({action:'small',operation:'share',id,document,nonce:attempt,filename,data:input.base64},current,ok=>{
      if(!ok&&current())Alert.alert('未能分享文件','请重试。');
     });
   }
  }catch{setError('无法读取主端配对信息，请重新扫码。');}
 }
 async function restore(){
  try{const value=await SecureStore.getItemAsync(storageKey),cancel=await SecureStore.getItemAsync(cancelKey);if(!active.current)return;
   savedBinding.current=value?savedPairing(value):undefined;
   if(cancel){if(!savedBinding.current)throw Error('cancel_previous_missing');binding.current=savedPairing(cancel);replacing.current=true;cancelRequested.current=true;setCanRestore(true);setStatus('cancel-error');}
   else{binding.current=savedBinding.current;setStatus(value?'connecting':'scan');}
   bindingReady.current=true;connect();}
  catch{if(active.current)setStatus('restore-error');}
 }
 useEffect(()=>{
  active.current=true;
  try{downloads.cleanCache();}catch{/* Stale cache must not block startup. */}
  startupUpdate??=checkForUpdate();void startupUpdate.then(value=>{if(active.current)setUpdate(value);});
  void (async()=>{
   if(!await localNetworkAccess(Platform,PermissionsAndroid)&&active.current)Alert.alert('需要本地网络权限','连接同一 Wi-Fi 下的电脑需要此权限。你可以在系统设置中允许 Homer 访问本地网络。',[{text:'稍后'},{text:'打开设置',onPress:()=>void Linking.openSettings()}]);
   await restore();
  })().catch(()=>{if(active.current)setStatus('restore-error');}).finally(()=>{if(active.current)setLoading(false);});
  const subscription=AppState.addEventListener('change',state=>{
   if(state==='active')void getPermission().catch(()=>{});
   if(state==='active'||state==='background')web.current?.injectJavaScript(
    `window.dispatchEvent(new CustomEvent('homer-mobile-app-state',{detail:${JSON.stringify(state)}}));true;`
   );
  });
  return()=>{active.current=false;downloads.cancel();if(cancelTimer.current)clearTimeout(cancelTimer.current);subscription.remove();};
 },[]);
 async function scanned(data:string){
  if(scanLock.current)return;scanLock.current=true;
  let address:Pairing;
  try{address=pairingAddress(data);}catch{setScanError(true);return;}
  binding.current=address;replacing.current=!!savedBinding.current;saveFailed.current=false;cancelRequested.current=false;initialSave.current=undefined;setCanRestore(replacing.current);nonce.current=randomUUID();downloads.cancel();
  setError('');setWasConnected(false);setStatus('connecting');setScanning(false);if(webFailed)setPage(value=>value+1);else connect();
 }
 async function handleFile(
  item:Parameters<typeof downloads.handle>[0],current:()=>boolean,ack:(ok:boolean)=>void,
 ){
  const final=item.action==='small'||item.action==='save'||item.action==='share';
  const saving=item.action==='save'||item.action==='small'&&item.operation==='save';
  let handedOff=false;
  try{
   const result=await downloads.handle(item,current,ok=>{
    if(final&&ok)handedOff=true;
    ack(ok);
   });
   if(active.current&&(result==='downloads'||result==='saved'))
    Alert.alert(result==='downloads'?'已保存到下载':Platform.OS==='ios'?'已存储到文件':'已保存');
  }catch{
   if(active.current&&handedOff)Alert.alert(saving?'未能保存文件':'未能分享文件','请重试。');
  }
 }
 const button=(text:string,onPress:()=>void)=><Pressable accessibilityRole="button" onPress={onPress} style={styles.button}><Text style={styles.buttonText}>{text}</Text></Pressable>;
 const primary=(text:string,onPress:()=>void)=><Pressable accessibilityRole="button" onPress={onPress} style={styles.primary}><Text style={styles.primaryText}>{text}</Text></Pressable>;
 const beginScan=async()=>{
  if(isIOS){
   if(requestingCamera.current)return;
   requestingCamera.current=true;
   try{
    const current=await getPermission();
    if(!active.current)return;
    if(!current.granted&&current.canAskAgain)await requestPermission();
   }catch{
    if(active.current)Alert.alert('无法请求相机权限','请重试，或在系统设置中检查相机权限。');
    return;
   }finally{requestingCamera.current=false;}
   if(!active.current)return;
  }
  scanLock.current=false;setScanError(false);setScanning(true);
 };
 const failChatPage=()=>{downloads.cancel();closeHtml();loaded.current=false;setLoading(false);setWebFailed(true);setError('聊天页面加载失败，请重试。');};
 const privacyLink=<Pressable accessibilityRole="link" onPress={openPrivacy} style={styles.privacyLink}><Text style={styles.privacyText}>隐私政策</Text></Pressable>;
 const screen=connectionScreen(status,wasConnected);
 const showWeb=screen==='chat'&&appearanceApplied&&!webFailed;
 const chatWaiting=status==='connecting'||status==='unavailable'||status==='pending';
 const chatNotice:Partial<Record<ConnectionStatus,string>>={connecting:'正在连接电脑…',pending:'请在电脑确认绑定这台设备。',denied:'设备未获批准或已停用，请在电脑检查设备状态。',version:'App 与电脑版本不匹配，请更新后重试。',unavailable:'暂时无法连接电脑，正在自动重试。请确认电脑上的 Homer 正在运行。','invitation-expired':'二维码已失效，请在电脑重新生成后扫码。','approval-timeout':'等待确认已超时，请在电脑重新生成二维码后扫码。','pairing-busy':'已有待确认请求，请在电脑处理后重新生成二维码并扫码。'};
 return <SafeAreaView style={styles.page} edges={['top','bottom','left','right']}>
  <StatusBar barStyle={theme==='dark'?'light-content':'dark-content'}/>
  {(screen!=='chat'||webFailed)&&<View style={styles.toolbar}><View style={styles.brand}>{screen!=='chat'&&<Image source={require('../assets/branding/odysseus-20261030/homer-odysseus-64.png')} accessible={false} style={styles.brandImage}/>}<Text style={styles.title}>Homer</Text></View>{screen==='chat'&&<Pressable accessibilityRole="button" onPress={beginScan} style={({pressed})=>[styles.scanButton,pressed&&styles.scanButtonPressed]}><Text style={styles.scanButtonText}>重新扫码</Text></Pressable>}</View>}
  {(screen!=='chat'||webFailed)&&updateVisible&&<View style={styles.updateNotice}><View style={styles.updateRow}><Text style={styles.updateText}>有新版本 {update!.version}</Text><Pressable accessibilityRole="link" onPress={()=>void openUpdate()} style={styles.button}><Text style={styles.buttonText}>前往更新</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="关闭更新提示" onPress={()=>void dismissUpdate()} style={styles.updateClose}><Text style={styles.buttonText}>×</Text></Pressable></View>{openError&&<Text accessibilityLiveRegion="polite" style={styles.updateError}>未能打开下载页，请重试。</Text>}</View>}
  <View style={styles.web}>
   <View style={[styles.web,screen!=='chat'&&styles.hiddenWeb]} pointerEvents={showWeb?'auto':'none'} accessibilityElementsHidden={!showWeb} importantForAccessibility={showWeb?'auto':'no-hide-descendants'}>
   <WebView<object> key={page} ref={web} source={source} style={[styles.web,!showWeb&&styles.transparent]} originWhitelist={['*']} incognito={false} cacheEnabled={false} thirdPartyCookiesEnabled={false} sharedCookiesEnabled={false} setSupportMultipleWindows={false}
    onShouldStartLoadWithRequest={request=>{const route=navigation(request.url,LOCAL_ORIGIN,request.isTopFrame!==false);if(route==='external')void Linking.openURL(request.url).catch(()=>setError('无法打开外部链接。'));return route==='internal';}}
    onMessage={({nativeEvent})=>void message(nativeEvent.data,nativeEvent.url,(nativeEvent as {isMainFrame?:boolean}).isMainFrame)}
    onOpenWindow={({nativeEvent})=>{const route=navigation(nativeEvent.targetUrl,LOCAL_ORIGIN);if(route==='external')void Linking.openURL(nativeEvent.targetUrl).catch(()=>setError('无法打开外部链接。'));else if(route==='internal')web.current?.injectJavaScript('location.assign('+JSON.stringify(nativeEvent.targetUrl)+');true;');}}
    onLoadStart={({nativeEvent})=>beginWebLoad(nativeEvent.url,nativeEvent.loading)} onLoadEnd={({nativeEvent})=>endWebLoad(nativeEvent.url)}
    onError={failChatPage} onContentProcessDidTerminate={failChatPage} onRenderProcessGone={failChatPage}
    onHttpError={event=>{if(event.nativeEvent.url===uri&&event.nativeEvent.statusCode>=400){setWebFailed(true);setError('主端暂不可用，请稍后重试。');}}}
   />
   {!webFailed&&(loading||!appearanceApplied)&&<ActivityIndicator color={colors.ink} style={styles.progress}/>}
   </View>
   {screen==='loading'&&<ActivityIndicator color={colors.ink} style={styles.center}/>}
   {screen==='welcome'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>连接你的电脑</Text><Text style={styles.description}>还没有绑定电脑，扫码连接后即可使用 Homer。</Text><View style={styles.bottomAction}>{primary('开始扫码',beginScan)}</View></View>}
   {screen==='connecting'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>正在连接电脑</Text><Text style={styles.description}>请保持电脑上的 Homer 运行。</Text><View style={styles.stateBox}><ActivityIndicator size="small" color={colors.ink}/><Text style={styles.stateText}>正在连接</Text></View></View>}
   {screen==='pending'&&<View style={styles.flow}><Text style={styles.eyebrow}>已扫码 · 还差一步</Text><Text accessibilityRole="header" style={styles.heading}>请在电脑确认绑定</Text><Text style={styles.description}>请在电脑上查看设备名称并确认绑定。</Text><View style={styles.stateBox}><ActivityIndicator size="small" color={colors.ink}/><Text style={styles.stateText}>正在等待电脑确认</Text></View>{button('重新扫码',beginScan)}</View>}
   {screen==='denied'&&<View style={styles.flow}><Text accessibilityRole="header" style={[styles.heading,styles.connectionErrorText]}>设备未获批准或已停用</Text><Text style={styles.description}>请在电脑的「设置 → 移动设备」中检查设备状态，或重新生成二维码后扫码。</Text>{primary('重新扫码',beginScan)}</View>}
   {screen==='invitation-expired'&&<View style={styles.flow}><Text accessibilityRole="header" style={[styles.heading,styles.connectionErrorText]}>二维码已失效</Text><Text style={styles.description}>请在电脑的「设置 → 移动设备」中重新生成二维码，然后扫码。</Text>{primary('重新扫码',beginScan)}</View>}
   {screen==='approval-timeout'&&<View style={styles.flow}><Text accessibilityRole="header" style={[styles.heading,styles.connectionErrorText]}>等待确认已超时</Text><Text style={styles.description}>请在电脑的「设置 → 移动设备」中重新生成二维码，然后扫码。</Text>{primary('重新扫码',beginScan)}</View>}
   {screen==='pairing-busy'&&<View style={styles.flow}><Text accessibilityRole="header" style={[styles.heading,styles.connectionErrorText]}>已有待确认请求</Text><Text style={styles.description}>请在电脑的「设置 → 移动设备」中处理已有请求，或重新生成二维码。要连接这台手机，请扫描新的二维码。</Text>{primary('重新扫码',beginScan)}</View>}
   {screen==='unavailable'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>暂时无法连接电脑</Text><Text style={styles.description}>请确认电脑上的 Homer 正在运行，并检查手机和电脑的网络。</Text><View style={[styles.stateBox,styles.retryNotice]}><ActivityIndicator size="small" color={colors.warning}/><Text accessibilityLiveRegion="polite" style={[styles.stateText,styles.retryText]}>正在自动重试</Text></View><View style={styles.bottomAction}><Pressable accessibilityRole="button" onPress={beginScan} style={styles.secondary}><Text style={styles.secondaryText}>重新扫码</Text></Pressable></View></View>}
   {screen==='version'&&<View style={styles.flow}><Text accessibilityRole="header" style={[styles.heading,styles.connectionErrorText]}>版本不匹配</Text><Text style={styles.description}>App 与电脑上的 Homer 版本不匹配，请更新后重试。</Text>{button('重新扫码',beginScan)}</View>}
   {screen==='saving'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>正在保存连接</Text><Text style={styles.description}>电脑已确认，请稍候。</Text><ActivityIndicator size="small" color={colors.ink}/></View>}
   {screen==='save-error'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>连接信息未能保存</Text><Text style={styles.description}>请重试保存，成功后即可继续。{canRestore?'也可以返回原连接。':''}</Text>{primary('重新保存',()=>void saveApproved(true))}</View>}
   {screen==='cancelling'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>正在取消绑定</Text><Text style={styles.description}>正在等待新电脑确认，请稍候。</Text><ActivityIndicator size="small" color={colors.ink}/></View>}
   {screen==='cancel-error'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>未能确认取消</Text><Text style={styles.description}>请保持新电脑上的 Homer 运行并重试；也可以先在电脑的「移动设备」中拒绝请求或重新生成二维码。</Text>{primary('重试取消',()=>void cancelReplacement())}{button('我已在电脑处理，返回原连接',()=>void finishCancellation())}</View>}
   {screen==='cancel-approved'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>电脑已确认绑定</Text><Text style={styles.description}>请先在新电脑的「移动设备」中删除这次绑定，再重试取消。</Text>{primary('重试取消',()=>void cancelReplacement())}</View>}
   {screen==='cancel-manual'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>请先在电脑处理请求</Text><Text style={styles.description}>无法确认请求是否已提交。请在新电脑的「移动设备」中拒绝待确认请求或重新生成二维码。</Text>{primary('我已在电脑处理，返回原连接',()=>void finishCancellation())}</View>}
   {screen==='restore-error'&&<View style={styles.flow}><Text accessibilityRole="header" style={styles.heading}>无法读取连接信息</Text><Text style={styles.description}>请重试，或重新打开 App。</Text>{primary('重试',()=>{setStatus('restoring');void restore();})}</View>}
   {canRestore&&!['saving','cancelling','cancel-error','cancel-approved','cancel-manual'].includes(screen)&&button('返回原连接',()=>void cancelReplacement())}
  </View>
  {screen==='chat'&&chatNotice[status]&&(!showWeb||status!=='connecting'&&status!=='unavailable')&&
   <View style={[styles.notice,status==='unavailable'&&styles.retryNotice,!chatWaiting&&styles.connectionError]}>
    <Text accessibilityRole={chatWaiting?undefined:'alert'} accessibilityLiveRegion={chatWaiting?'polite':undefined}
     style={[styles.message,status==='unavailable'&&styles.retryText,!chatWaiting&&styles.connectionErrorText]}>{chatNotice[status]}</Text>
    {!chatWaiting&&button('重新扫码',beginScan)}
   </View>}
  {!!error&&<View style={styles.notice}><Text accessibilityRole="alert" style={styles.message}>{error}</Text>{button('重试',()=>{loaded.current=false;documentId.current=undefined;setAppearanceApplied(false);setError('');setPage(value=>value+1);})}</View>}
  {(screen!=='chat'||webFailed)&&privacyLink}
  {html&&HtmlView&&<Modal visible onRequestClose={closeHtml}>
   <SafeAreaProvider><SafeAreaView style={styles.page}>
    <View style={styles.toolbar}><Text numberOfLines={1} style={[styles.title,styles.web]}>{html.title}</Text>{button('返回',closeHtml)}</View>
    {htmlError?<Text accessibilityRole="alert" style={styles.description}>无法打开文件预览，请返回后重试或在电脑端查看。</Text>:
     <HtmlView key={html.session} ref={htmlView} style={styles.web} office={html.office} onOffice={({nativeEvent})=>{
       if(!html.office||htmlOwner.current!==html.session||!loaded.current||nativeEvent.message.length>24000)return;
       try{
        const message=JSON.parse(nativeEvent.message);
        if(message.office==='failed'){setHtmlError(true);return;}
        if(!['annotate','focused'].includes(message.office))return;
        web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-office-message",{detail:'+JSON.stringify({...message,session:html.session})+'}));true;');
        if(message.office==='annotate')closeHtml();
       }catch{/* Ignore messages outside the Office reader contract. */}
     }} onError={()=>{if(htmlOwner.current===html.session)setHtmlError(true);}}
       onResource={({nativeEvent})=>{if(htmlOwner.current===html.session&&loaded.current)
        web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("homer-html-read",{detail:'+JSON.stringify({...nativeEvent,session:html.session})+'}));true;');
       }}/>}
   </SafeAreaView></SafeAreaProvider>
  </Modal>}
  <Modal visible={scanning} animationType="slide" onRequestClose={()=>{if(uri)setScanning(false);}}>
   <SafeAreaProvider>
   <SafeAreaView style={styles.page}>
    <View style={styles.toolbar}><Text style={styles.title}>连接 Homer</Text>{button('取消',()=>setScanning(false))}</View>
    <Text style={styles.message}>在电脑打开「设置 → 移动设备」，点击「添加移动设备」，再扫描二维码。</Text>
    {scanError?<View style={styles.scanContent}><Text accessibilityRole="header" style={styles.scanHeading}>二维码无法识别</Text><Text style={styles.description}>请扫描电脑 Homer「移动设备」中生成的二维码。</Text>{primary('重新扫码',()=>{setScanError(false);scanLock.current=false;})}</View>:permission?.granted?<View style={styles.cameraContainer}><CameraView style={styles.camera} facing="back" barcodeScannerSettings={{barcodeTypes:['qr']}} onBarcodeScanned={({data})=>void scanned(data)}/><View pointerEvents="none" style={styles.cameraFrame}/></View>:<View style={styles.scanContent}>
     <Text accessibilityRole="header" style={styles.scanHeading}>{cameraSettings?'相机权限未开启':'开启相机，扫描二维码'}</Text>
     <Text style={styles.description}>{cameraSettings?'请在设置中开启相机权限，返回后即可扫码。':'需要使用相机扫描电脑上的二维码。'}</Text>
     {cameraSettings?primary('去设置开启',openCameraSettings):primary('允许使用相机',()=>void requestPermission())}
    </View>}
    {privacyLink}
   </SafeAreaView>
   </SafeAreaProvider>
  </Modal>
 </SafeAreaView>;
}
const palettes={
 light:{canvas:'#f6f5f2',surface:'#fff',navigation:'#f6f5f2',ink:'#292825',muted:'#67645f',line:'#dedbd5',outline:'#cbc7bf',soft:'#eeece8',control:'#30302e',controlInk:'#fff',warning:'#77521e',warningBackground:'#f7eddf',error:'#922c3d',errorBackground:'#fff0f2'},
 dark:{canvas:'#000000',surface:'#151514',navigation:'#0c0c0b',ink:'#eeeae3',muted:'#b9b1a6',line:'#2b2a27',outline:'#6e6960',soft:'#151514',control:'#e8dfd2',controlInk:'#26221d',warning:'#d7ba8f',warningBackground:'#33281e',error:'#f0a4af',errorBackground:'#321e23'},
};
const createAppearanceStyles=(colors:typeof palettes.light)=>StyleSheet.create({
 transparent:{opacity:0},
 retryNotice:{backgroundColor:colors.warningBackground},retryText:{color:colors.warning},
 connectionError:{backgroundColor:colors.errorBackground},connectionErrorText:{color:colors.error},
 privacyLink:{minHeight:44,paddingHorizontal:16,alignItems:'center',justifyContent:'center'},privacyText:{fontSize:13,color:colors.muted,textDecorationLine:'underline'},
 updateNotice:{backgroundColor:colors.soft,borderBottomWidth:StyleSheet.hairlineWidth,borderColor:colors.line},updateRow:{flexDirection:"row",flexWrap:"wrap",alignItems:"center",paddingLeft:16},updateText:{fontSize:14,color:colors.ink,flexGrow:1,flexShrink:1},updateClose:{minWidth:44,minHeight:44,alignItems:"center",justifyContent:"center"},updateError:{fontSize:14,color:colors.muted,paddingHorizontal:16,paddingBottom:10},
 scanButton:{minHeight:44,paddingHorizontal:12,borderWidth:1,borderColor:colors.outline,borderRadius:10,backgroundColor:colors.surface,justifyContent:'center',alignItems:'center'},scanButtonPressed:{backgroundColor:colors.soft},scanButtonText:{fontSize:15,color:colors.ink},
 page:{flex:1,backgroundColor:colors.canvas},web:{flex:1,backgroundColor:colors.canvas},hiddenWeb:{position:'absolute',width:'100%',height:'100%',opacity:0},toolbar:{backgroundColor:colors.navigation,minHeight:48,paddingHorizontal:16,flexDirection:'row',alignItems:'center',justifyContent:'space-between',borderBottomWidth:StyleSheet.hairlineWidth,borderColor:colors.line},title:{fontSize:18,fontWeight:'600',color:colors.ink},brand:{flexDirection:'row',alignItems:'center',gap:7},brandImage:{width:24,height:24,resizeMode:'contain'},button:{minHeight:44,paddingHorizontal:14,justifyContent:'center',alignItems:'center',alignSelf:'flex-start'},buttonText:{fontSize:16,color:colors.ink},primary:{minHeight:50,borderRadius:12,backgroundColor:colors.control,justifyContent:'center',alignItems:'center',paddingHorizontal:16},primaryText:{fontSize:16,fontWeight:'600',color:colors.controlInk},secondary:{minHeight:50,borderRadius:12,borderWidth:1,borderColor:colors.outline,justifyContent:'center',alignItems:'center'},secondaryText:{fontSize:16,fontWeight:'600',color:colors.ink},center:{flex:1,alignItems:'center',justifyContent:'center',padding:24},message:{fontSize:16,lineHeight:24,color:colors.ink,padding:16},notice:{borderTopWidth:StyleSheet.hairlineWidth,borderColor:colors.line},progress:{position:'absolute',top:8,alignSelf:'center'},flow:{flex:1,paddingHorizontal:24,paddingTop:48,paddingBottom:24},heading:{fontSize:26,lineHeight:34,fontWeight:'700',color:colors.ink,marginBottom:12},description:{fontSize:16,lineHeight:25,color:colors.muted,marginBottom:24},eyebrow:{fontSize:14,fontWeight:'600',color:colors.ink,marginBottom:14},bottomAction:{marginTop:'auto'},stateBox:{minHeight:54,borderRadius:12,backgroundColor:colors.soft,paddingHorizontal:16,flexDirection:'row',alignItems:'center',gap:12,marginBottom:18},stateText:{fontSize:15,fontWeight:'600',color:colors.ink},scanContent:{paddingHorizontal:24,paddingTop:42},scanHeading:{fontSize:23,lineHeight:30,fontWeight:'700',color:colors.ink,marginBottom:8},cameraContainer:{marginHorizontal:24,marginTop:28,height:300,borderRadius:18,overflow:'hidden',alignItems:'center',justifyContent:'center'},camera:{width:'100%',height:'100%'},cameraFrame:{position:'absolute',width:170,height:170,borderWidth:2,borderColor:'#fff',borderRadius:18}
});

const appearanceStyles={light:createAppearanceStyles(palettes.light),dark:createAppearanceStyles(palettes.dark)};
