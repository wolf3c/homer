export function annotationPdf(label='Repeated label'){
 const stream=(contents:string,extra='')=>
  '<< /Length '+Buffer.byteLength(contents)+' '+extra+' >>\nstream\n'+contents+'\nendstream';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 560] /Resources << /Font << /F1 5 0 R >> /XObject << /Im 8 0 R >> >> /Contents 6 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 560] /CropBox [30 45 350 520] /Rotate 90 /Resources << /XObject << /Im 8 0 R >> >> /Contents 7 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  stream('BT /F1 22 Tf 50 490 Td ('+label+') Tj 0 -40 Td (Second item) Tj 0 -65 Td ('+label+') Tj ET\nq 140 0 0 100 50 155 cm /Im Do Q'),
  stream('q 140 0 0 100 65 310 cm /Im Do Q'),
  stream('ff664422558844bbccffee55>','/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'),
 ];
 let pdf='%PDF-1.7\n';
 const offsets=objects.map((value,index)=>{
  const offset=Buffer.byteLength(pdf);
  pdf+=(index+1)+' 0 obj\n'+value+'\nendobj\n';
  return offset;
 });
 const xref=Buffer.byteLength(pdf);
 pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('');
 return Buffer.from(pdf+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
}
