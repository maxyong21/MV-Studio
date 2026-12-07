// WhatsApp follow-ups: turn "Business name <phone>" lines into ready-to-send WhatsApp links.
//
// WhatsApp only opens a chat with a prefilled message (wa.me). The admin still presses Send
// in WhatsApp: automatic sending needs the paid Business API and the recipient's consent.
// No network calls here, so every rule is easy to test.

export const LIMITS={lines:200,business:160,template:1500,sender:80};
export const DAILY_CAUTION=15;

// Malaysian numbers. The national part is the number without the country code or leading 0.
const MOBILE=/^(?:11\d{8}|1[02-46-9]\d{7,8})$/;           // 011 has 8 digits after it; 010, 012–014, 016–019 have 7 (a few 8)
const LANDLINE=/^(?:3\d{7,8}|[4-79]\d{7}|8[0-9]\d{6})$/;     // 03, 04–07, 09, 08X (Sabah and Sarawak)
const VOIP=/^15\d{7,8}$/;                                   // 015: internet phone lines
const TOLL_FREE=/^1[378]00\d{6}$/;                          // 1-300, 1-700, 1-800

const groups=(digits,sizes)=>{let at=0;return sizes.map(size=>{const part=digits.slice(at,at+size);at+=size;return part;}).filter(Boolean);};
function formatMalaysian(national){
  if(/^11/.test(national))return `+60 11-${groups(national.slice(2),[4,4]).join(' ')}`;
  if(/^1/.test(national))return `+60 ${national.slice(0,2)}-${groups(national.slice(2),[3,4]).join(' ')}`;
  if(/^3/.test(national))return `+60 3-${groups(national.slice(1),[4,4]).join(' ')}`;
  if(/^8/.test(national))return `+60 ${national.slice(0,2)}-${groups(national.slice(2),[2,4]).join(' ')}`;
  return `+60 ${national.slice(0,1)}-${groups(national.slice(1),[3,4]).join(' ')}`;
}

// What kind of number this is, and whether WhatsApp can be opened for it.
//   ok: true  -> a chat link can be made (mobile, or a number outside Malaysia)
//   warn      -> a link can be made only after the admin confirms the number uses WhatsApp
//   ok: false -> no link at all
export function classifyPhone(input){
  const raw=String(input??'').trim();
  if(!raw)return {ok:false,kind:'missing',message:'Add a phone number after the business name.'};
  if(raw.length>40||!/^[+()\d.\s-]+$/.test(raw))return {ok:false,kind:'invalid',message:'This is not a phone number. Use digits only, for example 012-345 6789.'};
  const digits=raw.replace(/\D/g,'');
  if(TOLL_FREE.test(digits))return {ok:false,warn:true,kind:'toll_free',digits:`60${digits}`,display:`${digits.slice(0,1)}-${digits.slice(1,4)}-${groups(digits.slice(4),[2,4]).join('-')}`,message:'This is a 1-300 / 1-800 line. These are call-centre numbers and almost never have WhatsApp.'};
  let international;
  if(raw.startsWith('+'))international=digits;
  else if(digits.startsWith('00'))international=digits.slice(2);
  else if(digits.startsWith('60'))international=digits;
  else if(digits.startsWith('0'))international=`60${digits.slice(1)}`;
  else return {ok:false,kind:'invalid',message:'Start the number with 0 (for example 012-345 6789) or with the country code (+60).'};
  if(!/^[1-9]\d{7,14}$/.test(international))return {ok:false,kind:'invalid',message:'This number has too few or too many digits.'};
  // Singapore numbers have 8 digits: 8 or 9 start a mobile, 6 a landline, 3 an internet line.
  if(/^65[36]\d{7}$/.test(international))return {ok:false,warn:true,kind:international[2]==='6'?'landline':'voip',digits:international,display:`+65 ${international.slice(2,6)} ${international.slice(6)}`,message:'This is a Singapore office or internet line, which usually cannot receive WhatsApp. Find the business’s mobile or WhatsApp number instead.'};
  if(!international.startsWith('60'))return {ok:true,kind:'international',digits:international,display:`+${international}`,message:'This number is outside Malaysia. Check the country code before sending.'};
  const national=international.slice(2);
  const display=formatMalaysian(national);
  if(MOBILE.test(national))return {ok:true,kind:'mobile',digits:international,display};
  if(VOIP.test(national))return {ok:false,warn:true,kind:'voip',digits:international,display,message:'015 numbers are internet phone lines and usually cannot receive WhatsApp.'};
  if(LANDLINE.test(national))return {ok:false,warn:true,kind:'landline',digits:international,display,message:'This looks like a landline (office phone). Most landlines cannot receive WhatsApp. Find the business’s mobile or WhatsApp number instead.'};
  return {ok:false,kind:'invalid',message:'This does not look like a Malaysian phone number. Check the digits.'};
}

// One business per line. Accepted: "Name <012-345 6789>", "Name, 012-345 6789",
// "Name | 012-345 6789", "Name 012-345 6789" or a tab between them.
export function parseLines(text){
  const lines=String(text??'').split(/\r?\n/).map(line=>line.trim());
  const rows=[],seen=new Map();let skipped=0;
  lines.forEach((line,index)=>{
    if(!line)return;
    if(rows.length>=LIMITS.lines){skipped++;return;}
    let name=line,phone='';
    const bracket=line.match(/^(.*?)<\s*([^<>]*)\s*>\s*$/);
    if(bracket){name=bracket[1];phone=bracket[2];}
    else{const tail=line.match(/(\+?[\d(][\d\s().-]{5,}\d)\s*$/);if(tail){phone=tail[1];name=line.slice(0,tail.index);}}
    name=name.replace(/[\s,|:;\t-]+$/,'').replace(/^[\s"'“]+|[\s"'”]+$/g,'').replace(/\s+/g,' ').trim();
    const row={line:index+1,source:line,name,phone:phone.trim(),...classifyPhone(phone)};
    if(!row.name&&row.kind!=='invalid')Object.assign(row,{ok:false,warn:false,kind:'no_name',message:'Add the business name before the number, so the message greets the right business.'});
    else if(row.name.length>LIMITS.business)Object.assign(row,{ok:false,warn:false,kind:'invalid',message:`Keep the business name within ${LIMITS.business} characters.`});
    if(row.digits){
      if(seen.has(row.digits))Object.assign(row,{ok:false,warn:false,kind:'duplicate',message:`Same number as line ${seen.get(row.digits)}. Each business is messaged once.`});
      else seen.set(row.digits,row.line);
    }
    rows.push(row);
  });
  return {rows,skipped};
}

const PLACEHOLDERS=['business','sender'];
export function checkTemplate(template){
  const text=String(template??'');
  if(!text.trim())return 'Write the message first.';
  if(text.length>LIMITS.template)return `Keep the message within ${LIMITS.template.toLocaleString('en-MY')} characters.`;
  const unknown=[...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map(match=>match[1]).filter(key=>!PLACEHOLDERS.includes(key));
  if(unknown.length)return `Unknown placeholder: {{${unknown[0]}}}. Use {{business}} or {{sender}}.`;
  if(/\{\{|\}\}/.test(text.replace(/\{\{\s*(business|sender)\s*\}\}/g,'')))return 'A placeholder is not closed. Write it as {{business}}.';
  return '';
}
export function renderMessage(template,{business='',sender=''}={}){
  const clean=value=>String(value??'').replace(/[\r\n\t]+/g,' ').trim();
  return String(template??'').replace(/\{\{\s*business\s*\}\}/g,clean(business)).replace(/\{\{\s*sender\s*\}\}/g,clean(sender)||'MV Studio').replace(/\r\n/g,'\n').trim();
}
// encodeURIComponent writes spaces as %20; WhatsApp would show a "+" from URLSearchParams literally.
export const whatsappLink=(digits,message)=>/^[1-9]\d{7,14}$/.test(String(digits))?`https://wa.me/${digits}?text=${encodeURIComponent(message)}`:'';

export const localDay=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`:'';};

export const defaultTemplates={
  en:`Hi, this is *{{sender}}* from *MV Studio*, a small web development team in Malaysia.

I emailed {{business}} recently about a simple website idea and wanted to check it reached you.

We build websites for small businesses, with clear fixed prices, and you work directly with the two of us who build it.

Would you be open to a 10-minute chat this week? No pressure at all. If now isn't the right time, feel free to ignore this message. Thank you for your time, and all the best with your business! 🙏

👉 https://mv-aistudio.vercel.app`,
  ms:`Hai, saya *{{sender}}* dari *MV Studio*, pasukan pembangunan web kecil di Malaysia.

Saya ada menghantar e-mel kepada {{business}} baru-baru ini tentang idea laman web yang ringkas, dan ingin memastikan e-mel itu sampai kepada anda.

Kami membina laman web untuk perniagaan kecil dengan harga tetap yang jelas, dan anda berurusan terus dengan kami berdua yang membinanya.

Adakah anda berminat untuk berbual selama 10 minit minggu ini? Tiada paksaan langsung. Jika masanya belum sesuai, abaikan sahaja mesej ini. Terima kasih atas masa anda, dan semoga perniagaan anda terus maju! 🙏

👉 https://mv-aistudio.vercel.app`,
  zh:`您好，我是 *MV Studio* 的 *{{sender}}*，我们是马来西亚的一个小型网站开发团队。

我之前给 {{business}} 发过一封电邮，分享了一个简单的网站想法，想确认一下您是否收到。

我们为小型企业制作网站，价格固定透明，您会直接与负责开发的我们两人沟通。

这周方便花 10 分钟聊一聊吗？完全没有压力。如果现在时机不合适，忽略这条信息就好。感谢您抽空阅读，祝生意兴隆！🙏

👉 https://mv-aistudio.vercel.app`,
};
