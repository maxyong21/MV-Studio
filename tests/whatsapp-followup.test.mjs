import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {database} from './helpers/database.mjs';
import {classifyPhone,parseLines,checkTemplate,renderMessage,whatsappLink,defaultTemplates,localDay,LIMITS} from '../src/admin/whatsapp-followup.mjs';

test('mobile numbers open WhatsApp; landlines, internet lines and toll-free numbers raise an alert',()=>{
  const cases=[
    ['012-345 6789','mobile','60123456789',true],
    ['+60 12-345 6789','mobile','60123456789',true],
    ['60123456789','mobile','60123456789',true],
    ['011-1234 5678','mobile','601112345678',true],
    ['019 400 4878','mobile','60194004878',true],
    ['0060 13-921 1136','mobile','60139211136',true],
    ['+65 9123 4567','international','6591234567',true],
    ['07-224 3663','landline','6072243663',false],
    ['+65 6988 6675','landline','6569886675',false],
    ['+65 3157 1234','voip','6531571234',false],
    ['03-2161 1234','landline','60321611234',false],
    ['04-229 3248','landline','6042293248',false],
    ['088-123 456','landline','6088123456',false],
    ['015-4800 1234','voip','601548001234',false],
    ['1-300-88-1234','toll_free','601300881234',false],
  ];
  for(const [input,kind,digits,ok] of cases){
    const result=classifyPhone(input);
    assert.equal(result.kind,kind,input);assert.equal(result.digits,digits,input);assert.equal(result.ok,ok,input);
    if(!ok){assert.equal(result.warn,true,`${input} should be confirmable, not refused`);assert.ok(result.message.length>20);}
  }
  assert.equal(classifyPhone('+60 12-345 6789').display,'+60 12-345 6789');
  assert.equal(classifyPhone('011-1234 5678').display,'+60 11-1234 5678');
  assert.equal(classifyPhone('07-224 3663').display,'+60 7-224 3663');
  for(const [input,kind] of [['','missing'],['call me','invalid'],['123456789','invalid'],['012-34','invalid'],['0123','invalid'],['01-2345','invalid'],['+60 99 999','invalid'],['javascript:alert(1)','invalid'],['9'.repeat(50),'invalid']]){
    const result=classifyPhone(input);
    assert.equal(result.kind,kind,input);assert.equal(result.ok,false,input);assert.ok(!result.warn,input);assert.ok(!result.digits||kind==='invalid',input);
  }
});

test('pasted lines are read in the common formats, with duplicates and missing names caught',()=>{
  const {rows,skipped}=parseLines([
    'Key2Win Tuition Centre <012-345 6789>',
    '',
    "Kim's Florist, 012-319 7772",
    'Klinik Aman 14 Jam | 013-921 1136',
    'Omega Tuition Centre 07-224 3663',
    'Duplicate Centre <+60 12-345 6789>',
    '<019-400 4878>',
    'No number here',
    '"Quoted Name"\t016-222 3333',
  ].join('\r\n'));
  assert.equal(skipped,0);
  assert.deepEqual(rows.map(row=>[row.line,row.name,row.kind]),[
    [1,'Key2Win Tuition Centre','mobile'],
    [3,"Kim's Florist",'mobile'],
    [4,'Klinik Aman 14 Jam','mobile'],
    [5,'Omega Tuition Centre','landline'],
    [6,'Duplicate Centre','duplicate'],
    [7,'','no_name'],
    [8,'No number here','missing'],
    [9,'Quoted Name','mobile'],
  ]);
  assert.match(rows[4].message,/line 1/);assert.equal(rows[4].ok,false);
  const many=parseLines(Array.from({length:LIMITS.lines+5},(_,i)=>`Business ${i} <012-345 ${String(1000+i).padStart(4,'0')}>`).join('\n'));
  assert.equal(many.rows.length,LIMITS.lines);assert.equal(many.skipped,5);
  assert.ok(parseLines(`${'x'.repeat(LIMITS.business+1)} <012-345 6789>`).rows[0].message);
  assert.deepEqual(parseLines('').rows,[]);assert.deepEqual(parseLines(undefined).rows,[]);
});

test('the message fills in each business and sender, and bad templates are refused',()=>{
  for(const [language,template] of Object.entries(defaultTemplates)){
    assert.equal(checkTemplate(template),'',language);
    const text=renderMessage(template,{business:'Key2Win Tuition Centre',sender:'Vincent Teo'});
    assert.ok(text.includes('Key2Win Tuition Centre'),language);assert.ok(text.includes('Vincent Teo'),language);
    assert.doesNotMatch(text,/\{\{|\}\}/,language);assert.ok(text.includes('https://mv-aistudio.vercel.app'),language);
    assert.ok(template.length<=LIMITS.template,language);
  }
  assert.ok(checkTemplate(''));assert.ok(checkTemplate('   '));
  assert.match(checkTemplate('Hi {{company_name}}'),/Unknown placeholder/);
  assert.match(checkTemplate('Hi {{business}'),/not closed/);
  assert.ok(checkTemplate('x'.repeat(LIMITS.template+1)));
  // A name cannot inject extra lines into the message.
  assert.equal(renderMessage('Hi {{ business }}.',{business:'Bad\nName\r\n'}),'Hi Bad Name.');
  assert.equal(renderMessage('From {{sender}}',{sender:''}),'From MV Studio');
});

test('WhatsApp links encode the whole message and refuse anything but a plain number',()=>{
  const text='Hi *Kim*,\nline two & more? 🙏 100% #1 https://mv-aistudio.vercel.app';
  const link=whatsappLink('60123192772',text);
  const url=new URL(link);
  assert.equal(url.origin+url.pathname,'https://wa.me/60123192772');
  assert.equal(url.searchParams.get('text'),text);
  assert.ok(!link.includes('+'),'Spaces must be %20, not +');
  for(const bad of ['','0123456789','+60123456789','6012/../x','60123456789?x=1',undefined])assert.equal(whatsappLink(bad,text),'',String(bad));
  assert.equal(localDay('2026-12-03T10:00:00'),'2026-12-03');assert.equal(localDay('nonsense'),'');
});

test('only administrators can read or record follow-ups, and only as themselves',async()=>{
  const db=await database();
  try{
    const sql=await readFile('supabase/migrations/20261203_whatsapp_followups.sql','utf8');
    const adminId=crypto.randomUUID(),otherId=crypto.randomUUID(),userId=crypto.randomUUID();
    for(const id of [adminId,otherId,userId])await db.query('insert into auth.users(id) values ($1)',[id]);
    await db.query('insert into admin_users(user_id) values ($1),($2)',[adminId,otherId]);
    await db.query("insert into public.whatsapp_followups(business_name,phone,sent_by) values ('Kept business','60123456789',$1)",[adminId]);
    await db.exec(sql);await db.exec(sql);
    assert.equal((await db.query('select count(*)::int as n from public.whatsapp_followups')).rows[0].n,1,'Re-running the migration keeps existing rows');
    await assert.rejects(db.query("insert into public.whatsapp_followups(business_name,phone) values ('Bad','0123456789')"),error=>error.code==='23514');
    await assert.rejects(db.query("insert into public.whatsapp_followups(business_name,phone,language) values ('Bad','60123456789','fr')"),error=>error.code==='23514');
    // Visitors: nothing at all.
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from public.whatsapp_followups'),error=>error.code==='42501');
    await assert.rejects(db.query("insert into public.whatsapp_followups(business_name,phone) values ('X','60123456789')"),error=>error.code==='42501');
    // An ordinary signed-in account: sees nothing, writes nothing.
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[userId]);
    assert.equal((await db.query('select count(*)::int as n from public.whatsapp_followups')).rows[0].n,0);
    await assert.rejects(db.query("insert into public.whatsapp_followups(business_name,phone) values ('X','60123456789')"),error=>error.code==='42501');
    assert.equal((await db.query('delete from public.whatsapp_followups returning id')).rows.length,0);
    await assert.rejects(db.query("update public.whatsapp_followups set business_name='Changed'"),error=>error.code==='42501');
    // An administrator: reads the shared list, records sends as themselves only, never edits history.
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[adminId]);
    assert.equal((await db.query('select count(*)::int as n from public.whatsapp_followups')).rows[0].n,1);
    const saved=(await db.query("insert into public.whatsapp_followups(business_name,phone,language) values ('Key2Win','60123456789','ms') returning sent_by")).rows[0];
    assert.equal(saved.sent_by,adminId);
    await assert.rejects(db.query("insert into public.whatsapp_followups(business_name,phone,sent_by) values ('Impersonated','60123456789',$1)",[otherId]),error=>error.code==='42501');
    await assert.rejects(db.query("update public.whatsapp_followups set business_name='Changed'"),error=>error.code==='42501');
    assert.equal((await db.query("delete from public.whatsapp_followups where business_name='Key2Win' returning id")).rows.length,1);
    // With an authenticator turned on, a password-only session is not an administrator.
    await db.exec('reset role');await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')",[adminId]);
    await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[adminId]);
    await db.query(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify({sub:adminId,aal:'aal1'})]);
    assert.equal((await db.query('select count(*)::int as n from public.whatsapp_followups')).rows[0].n,0);
    await db.query(`select set_config('request.jwt.claims',$1,false)`,[JSON.stringify({sub:adminId,aal:'aal2'})]);
    assert.equal((await db.query('select count(*)::int as n from public.whatsapp_followups')).rows[0].n,1);
  }finally{await db.close();}
});
