import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
export async function recoveryPdf(codes:string[]){
 const doc=await PDFDocument.create();
 const page=doc.addPage([595.28,841.89]);
 page.drawRectangle({x:0,y:0,width:595.28,height:841.89,color:rgb(1,1,1)});
 const font=await doc.embedFont(StandardFonts.Helvetica);
 const bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const mono=await doc.embedFont(StandardFonts.Courier);
 page.drawText('namiyama admin',{x:56,y:776,size:12,font,color:rgb(.4,.4,.4)});
 page.drawText('Recovery codes',{x:56,y:732,size:26,font:bold});
 page.drawText('Keep this document in a safe place. Each code can be used only once.',{x:56,y:695,size:11,font});
 page.drawText('Use a recovery code if both your passkey and authenticator are unavailable.',{x:56,y:677,size:10,font});
 codes.forEach((code,i)=>page.drawText(`${String(i+1).padStart(2,'0')}    ${code}`,{x:72,y:624-i*32,size:13,font:mono}));
 page.drawText('Newly generated codes replace all previous recovery codes.',{x:56,y:190,size:11,font});
 page.drawText(`Generated: ${new Date().toISOString()}`,{x:56,y:72,size:10,font,color:rgb(.4,.4,.4)});
 return doc.save();
}
export async function downloadRecovery(codes:string[]){
 const bytes=await recoveryPdf(codes);
 const blob=new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
 const url=URL.createObjectURL(blob);
 const anchor=document.createElement('a');anchor.href=url;anchor.download='namiyama-recovery-codes.pdf';document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
