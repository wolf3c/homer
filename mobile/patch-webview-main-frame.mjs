import {readFileSync,writeFileSync} from 'node:fs';

const dependency=new URL('node_modules/react-native-webview/',import.meta.url);
function patch(path,changes){
 const url=new URL(path,dependency);
 let source=readFileSync(url,'utf8');
 for(const [original,updated] of changes){
  if(source.includes(updated))continue;
  if(source.split(original).length!==2)throw Error('Unsupported react-native-webview main-frame bridge: '+path);
  source=source.replace(original,updated);
 }
 if(source!==readFileSync(url,'utf8'))writeFileSync(url,source);
}
patch('src/RNCWebViewNativeComponent.ts',[
 ['  data: string;\n}>;\nexport type WebViewOpenWindowEvent', '  data: string;\n  isMainFrame: boolean;\n}>;\nexport type WebViewOpenWindowEvent'],
]);
patch('apple/RNCWebViewImpl.m',[
 ['      _onMessage(event);','      event[@"isMainFrame"] = @(message.frameInfo.isMainFrame);\n      _onMessage(event);'],
]);
patch('apple/RNCWebView.mm',[
 ['.data = nullSafeString([dictionary valueForKey:@"data"])','.data = nullSafeString([dictionary valueForKey:@"data"]),\n                    .isMainFrame = static_cast<bool>([[dictionary valueForKey:@"isMainFrame"] boolValue])'],
]);
patch('android/src/main/java/com/reactnativecommunity/webview/RNCWebView.java',[
 ['RNCWebView.this.onMessage(message.getData(), sourceOrigin.toString());','RNCWebView.this.onMessage(message.getData(), sourceOrigin.toString(), isMainFrame);'],
 ['public void onMessage(String message, String sourceUrl) {','public void onMessage(String message, String sourceUrl) {\n        onMessage(message, sourceUrl, false);\n    }\n\n    private void onMessage(String message, String sourceUrl, boolean isMainFrame) {'],
 ['data.putString("data", message);','data.putString("data", message);\n                    data.putBoolean("isMainFrame", isMainFrame);'],
 ['eventData.putString("data", message);','eventData.putString("data", message);\n            eventData.putBoolean("isMainFrame", isMainFrame);'],
]);
