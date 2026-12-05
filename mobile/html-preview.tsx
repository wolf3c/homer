import {requireNativeView,requireOptionalNativeModule} from 'expo';
import type {ComponentType,Ref} from 'react';
import {Platform,type ViewProps} from 'react-native';

export type HtmlViewHandle={complete:(id:number,mime:string|null,data:string|null)=>Promise<void>};

type HtmlViewProps=ViewProps&{
 ref:Ref<HtmlViewHandle>;
 office?:string;
 onOffice?:(event:{nativeEvent:{message:string}})=>void;
 onResource:(event:{nativeEvent:{id:number;resource?:string}})=>void;
 onError:(event:{nativeEvent:object})=>void;
};
let nativeView:ComponentType<HtmlViewProps>|undefined;

export function htmlPreviewView(){
 if(Platform.OS!=='android'&&(Platform.OS!=='ios'||Number.parseInt(String(Platform.Version),10)<18))return;
 if(!nativeView&&requireOptionalNativeModule('HomerHtmlPreview'))nativeView=requireNativeView('HomerHtmlPreview');
 return nativeView;
}

export function nativeHtmlSupported(){
 return Platform.OS==='android'||Platform.OS==='ios'&&Number.parseInt(String(Platform.Version),10)>=27;
}
