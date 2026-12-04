import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import {verifyFile,sanitizeImage,validateAttachment} from '../server/announcement-attachments.js';

function office(ext,extra=[]){
 const zip=new AdmZip();
 zip.addFile('[Content_Types].xml',Buffer.from('<Types/>'));
 zip.addFile(({docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'})[ext],Buffer.from('<root/>'));
 for(const [name,bytes] of extra)zip.addFile(name,bytes);
 return zip.toBuffer();
}
test('accepts benign DOCX, XLSX and PPTX containers',async()=>{
 for(const ext of ['docx','xlsx','pptx'])await verifyFile(ext,office(ext));
});
test('rejects mismatched Office document extensions',async()=>{
 await assert.rejects(verifyFile('docx',office('xlsx')),/Invalid Office document structure/);
});
test('rejects Office macro payloads',async()=>{
 await assert.rejects(verifyFile('docx',office('docx',[['word/vbaProject.bin',Buffer.from('unsafe')]])),/Unsafe Office document/);
});
test('rejects Office executable payloads',async()=>{
 await assert.rejects(verifyFile('docx',office('docx',[['word/payload.exe',Buffer.from('unsafe')]])),/Unsafe Office document/);
});
test('rejects Office traversal payloads with raw ZIP entry names',async()=>{
 const safe=office('docx',[['word/AA/evil.txt',Buffer.from('unsafe')]]);
 const oldName=Buffer.from('word/AA/evil.txt');
 const newName=Buffer.from('word/../evil.txt');
 assert.equal(oldName.length,newName.length);
 const crafted=Buffer.from(safe);
 let replacements=0;
 for(let i=0;i<=crafted.length-oldName.length;i++){
  if(crafted.subarray(i,i+oldName.length).equals(oldName)){
   newName.copy(crafted,i);replacements++;i+=oldName.length-1;
  }
 }
 assert.equal(replacements,2,'ZIP local and central directory names must both be replaced');
 const entries=new AdmZip(crafted).getEntries().map(e=>e.entryName);
 assert.ok(entries.includes('word/../evil.txt'),'crafted ZIP must retain traversal name');
 await assert.rejects(verifyFile('docx',crafted),/Unsafe Office document/);
});
test('rejects excessive Office entry count',async()=>{
 const zip=new AdmZip();
 zip.addFile('[Content_Types].xml',Buffer.from('x'));
 zip.addFile('word/document.xml',Buffer.from('x'));
 for(let i=0;i<2000;i++)zip.addFile('word/part'+i+'.xml',Buffer.from('x'));
 await assert.rejects(verifyFile('docx',zip.toBuffer()),/Office archive exceeds safety limits/);
});
test('rejects corrupt Office archives, PDF mismatch, malformed UTF-8 and binary text',async()=>{
 await assert.rejects(verifyFile('docx',Buffer.from('PK\\x03\\x04junk')),/Invalid Office/);
 await assert.rejects(verifyFile('pdf',Buffer.from('not a pdf')),/Unsupported or mismatched file/);
 await assert.rejects(verifyFile('txt',Buffer.from([0xff])),/encoded|encoding|UTF-8|valid/i);
 await assert.rejects(verifyFile('txt',Buffer.from([0])),/Invalid text file/);
});
test('valid animated GIF is preserved byte-for-byte',async()=>{
 const gif=await sharp({create:{width:3,height:3,channels:4,background:'#ff0000'}}).gif().toBuffer();
 await verifyFile('gif',gif);
 assert.deepEqual(await sanitizeImage('gif',gif),gif);
});
test('corrupt GIF payload with valid signature is rejected',async()=>{
 const corrupt=Buffer.from('GIF89a0000000000000000');
 await assert.rejects(sanitizeImage('gif',corrupt),/Invalid image data/);
});
test('rejects unsupported extensions, mismatched images and files over 10 MB',async()=>{
 assert.throws(()=>validateAttachment('malware.js',Buffer.from('x')),/Unsupported/);
 assert.throws(()=>validateAttachment('large.pdf',Buffer.alloc(10*1024*1024+1)),/Invalid file size/);
 await assert.rejects(verifyFile('png',Buffer.from('%PDF-1.4\\n')),/Image contents do not match extension/);
});
