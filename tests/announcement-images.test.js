import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {sanitizeImage,validateAttachment} from '../server/announcement-attachments.js';

test('JPEG upload strips EXIF and retains a valid image',async()=>{
 const input=await sharp({create:{width:16,height:16,channels:3,background:'#123456'}})
  .jpeg().withExif({IFD0:{Artist:'private photographer'}}).toBuffer();
 assert.match(JSON.stringify((await sharp(input).metadata()).exif?.toString('hex')||''),/./);
 const output=await sanitizeImage('jpg',input);
 const metadata=await sharp(output).metadata();
 assert.equal(metadata.format,'jpeg');
 assert.equal(metadata.exif,undefined);
 assert.equal(metadata.xmp,undefined);
});
test('PNG and WebP are decoded and re-encoded without EXIF',async()=>{
 const base=sharp({create:{width:8,height:8,channels:3,background:'#abcdef'}});
 for(const ext of ['png','webp']){
  const input=await base.clone().toFormat(ext).withExif({IFD0:{Artist:'private'}}).toBuffer();
  const output=await sanitizeImage(ext,input);
  const metadata=await sharp(output).metadata();
  assert.equal(metadata.format,ext);
  assert.equal(metadata.exif,undefined);
 }
});
test('corrupted images are rejected',async()=>{
 await assert.rejects(sanitizeImage('png',Buffer.from('not a png')),/Invalid image/);
});
test('unsupported filenames and oversized files are rejected',()=>{
 assert.throws(()=>validateAttachment('../evil.png',Buffer.from('x')),/Invalid filename/);
 assert.throws(()=>validateAttachment('evil.svg',Buffer.from('x')),/Unsupported file type/);
 assert.throws(()=>validateAttachment('photo.jpg',Buffer.alloc(10*1024*1024+1)),/Invalid file size/);
});
