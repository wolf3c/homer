import {detectMedia,MEDIA_POLICY} from './media-policy.js';
import {completePng} from './native-generated-files.js';

export const imageFormats=['png','jpeg','webp'] as const;
export type ImageFormat=(typeof imageFormats)[number];

export async function validateMarkup(reference:{bytes:Buffer;mime:string},markup:{bytes:Buffer;mime:string}){
  const {default:sharp}=await import('sharp');
  const options={failOn:'warning',limitInputPixels:MEDIA_POLICY.maxPixels} as const;
  let referenceSize,layer,alpha;
  try{
    if(markup.mime!=='image/png'||detectMedia(markup.bytes)!=='image/png'||!completePng(markup.bytes))throw Error();
    const image=sharp(markup.bytes,options);
    layer=await image.metadata();
    referenceSize=(await sharp(reference.bytes,options).metadata()).autoOrient;
    alpha=layer.hasAlpha?(await image.stats()).channels.at(-1)?.min:undefined;
  }catch{throw Error('membership_image_markup_invalid');}
  if(layer.width!==referenceSize.width||layer.height!==referenceSize.height)
    throw Error('membership_image_markup_dimensions');
  if(alpha!==0)throw Error('membership_image_markup_transparency_required');
}

// libjpeg can conceal a missing scan by returning replacement pixels.
function completeJpeg(bytes:Buffer){
  let inScan=false,hasScan=false,hasScanData=false;
  for(let offset=2;offset<bytes.length;){
    if(inScan){
      const markerOffset=bytes.indexOf(0xff,offset);
      if(markerOffset<0)return false;
      hasScanData ||= markerOffset>offset;
      offset=markerOffset;
    }else if(bytes[offset]!==0xff)return false;
    while(bytes[offset]===0xff)offset++;
    const marker=bytes[offset++];
    if(inScan&&marker===0){
      hasScanData=true;
      continue;
    }
    if(inScan&&marker!==undefined&&marker>=0xd0&&marker<=0xd7)continue;
    if(inScan){
      if(!hasScanData)return false;
      hasScan=true;
      inScan=false;
    }
    if(marker===0xd9)return hasScan&&offset===bytes.length;
    if(marker===undefined||marker<0xc0||marker===0xd8||(marker>=0xd0&&marker<=0xd7)||offset+2>bytes.length)
      return false;
    const length=bytes.readUInt16BE(offset);
    if(length<2||offset+length>bytes.length)return false;
    if(marker===0xda){
      if(length<8||length!==6+2*bytes[offset+2]!)return false;
      inScan=true;
      hasScanData=false;
    }
    offset+=length;
  }
  return false;
}

export async function decodeMembershipImage(encoded:string,format:ImageFormat){
  if(encoded.length>Math.ceil(MEDIA_POLICY.imageBytes/3)*4||encoded.length%4!==0||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))throw Error('membership_image_result_unconfirmed');
  const bytes=Buffer.from(encoded,'base64'),mime=detectMedia(bytes);
  if(bytes.length>MEDIA_POLICY.imageBytes||bytes.toString('base64')!==encoded||mime!=='image/'+format)
    throw Error('membership_image_result_unconfirmed');
  try{
    if((format==='png'&&!completePng(bytes))||(format==='jpeg'&&!completeJpeg(bytes)))throw Error();
    const {default:sharp}=await import('sharp');
    await sharp(bytes,{failOn:'warning',limitInputPixels:MEDIA_POLICY.maxPixels}).stats();
  }catch{throw Error('membership_image_result_unconfirmed');}
  return {bytes,mime};
}
