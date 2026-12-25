import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {isEmail} from '../js/util.js';
import {createRequester} from '../js/http.js';
import {parseInput,parseQuery,state,newSession,computeConfidence,runQuery,allSources,serializeSession} from '../js/engine.js';
import {SOURCES_USER,SOURCES_EMAIL,tabParse} from '../js/sources.js';
const response=(data,status=200,url='https://example.org')=>({status,json:()=>data,text:JSON.stringify(data),url});
test('Entrada y deduplicación',()=>{
 assert.equal(isEmail('a..b@example.org'),false);assert.equal(isEmail('a@-example.org'),false);
 assert.equal(isEmail('a+b@example.org'),true);
 assert.equal(parseQuery('mailto:a@example.org?subject=hola').value,'a@example.org');
 assert.equal(parseInput('@demo demo DEMO').length,1);
 assert.equal(parseQuery('https://instagram.com/reel/foo').type,'invalid');
});
test('HTML genérico, reto y alias parcial quedan indeterminados',async()=>{
 const s=SOURCES_USER.find(s=>s.id==='ngl');
 for(const title of ['Welcome','Just a moment','demouser2']) {
 const r=tabParse(s,{url:s.profileUrl('demouser'),title,html:`<title>${title}</title>`},'demouser');assert.equal(r.status,'unknown');
 }
 assert.equal(tabParse(s,{url:s.profileUrl('demouser'),title:'demouser | NGL',html:'<title>demouser | NGL</title>'},'demouser').status,'found');
 assert.equal((await s.check('demouser',{req:async()=>({status:200,url:s.profileUrl('demouser'),text:'<title>Welcome</title>'})})).status,'unknown');
});
test('GitLab no acepta primer alias aproximado',async()=>{
 const s=SOURCES_USER.find(s=>s.id==='gitlab');
 assert.equal((await s.check('demo',{req:async()=>response([{id:1,username:'demox'}])})).status,'unknown');
});
test('Correo GitHub requiere coincidencia pública exacta',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-github-users');
 for(const [email,status] of [['other@example.org','unknown'],['a@example.org','found']]) {
 const r=await s.check('a@example.org',{req:async url=>response(url.includes('/search/')?{total_count:1,items:[{login:'demo'}]}:{login:'demo',email})});assert.equal(r.status,status);
 }
});
test('Commits ajenos y búsquedas incompletas no producen positivos',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-github-commits');
 assert.equal((await s.check('a@example.org',{req:async()=>response({total_count:1,items:[{commit:{author:{email:'b@example.org'}}}]})})).status,'unknown');
 assert.equal((await s.check('a@example.org',{req:async()=>response({total_count:0,incomplete_results:true})})).status,'unknown');
});
test('Avatar, nombre de pila y ubicación no dan vínculo alto',()=>{
 state.session=newSession();
 const results=['a','b'].map(source=>({source,name:source,status:'found',query:'Q1',profile:{displayName:'Juan',location:'Madrid'},avatarHash:'1234567890abcdef',avatarSha256:'same'}));
 state.session.queries=[{id:'Q1',type:'username',value:'demo',results}];computeConfidence();
 assert.ok(results.every(r=>r.confidence==='media'));
 results.forEach(r=>{delete r.avatarHash;delete r.avatarSha256;});computeConfidence();assert.ok(results.every(r=>r.confidence==='baja'));
});
test('Controles inconclusos y positivos falsos se rechazan',async()=>{
 globalThis.chrome={storage:{local:{set:async()=>{}}}};
 const s=SOURCES_USER.find(s=>s.id==='github'),orig=s.check;
 state.settings={...state.settings,avatars:false,tab:false,disabled:allSources().filter(x=>x.id!==s.id).map(x=>x.id)};
 try {for(const [control,expected] of [['unknown','unknown'],['found','na'],['notfound','found']]){
 state.session=newSession();state.controller=new AbortController();
 s.check=async u=>u==='demo'?{status:'found',profile:{username:'demo'}}:{status:control};
 const q=await runQuery({type:'username',value:'demo'},'test');assert.equal(q.results[0].status,expected);
 }}finally{s.check=orig;}
});
test('HTTP 429 frena nuevas peticiones del mismo dominio',async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response('limit',{status:429});};
 try{const req=createRequester({trace:[],timeout:1000,signal:new AbortController().signal})('test','Q1');
 assert.equal((await req.req('https://example.org/a')).status,429);
 await assert.rejects(req.req('https://example.org/b'),/429/);assert.equal(calls,1);
 }finally{globalThis.fetch=original;}
});
test('Trazabilidad mide bytes UTF-8 y respeta cancelación previa',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>new Response('á');const trace=[];
 try{const controller=new AbortController();const req=createRequester({trace,timeout:1000,signal:controller.signal})('test','Q1');
 await req.req('https://example.org');assert.equal(trace[0].bytes,2);
 controller.abort();await assert.rejects(req.req('https://example.org'));
 }finally{globalThis.fetch=original;}
});
test('El control negativo en pestaña distingue el 404 del bloqueo',()=>{
 const s=SOURCES_USER.find(s=>s.id==='ngl');
 assert.equal(tabParse(s,{url:s.profileUrl('demo'),title:'404 Not Found',html:''},'demo').status,'notfound');
 assert.equal(tabParse(s,{url:s.profileUrl('demo'),title:'404 Not Found',html:'',challenge:true},'demo').status,'unknown');
});
import {searchPublicEmail,validateMention,emailBudget} from '../js/email.js';
test('Paginación encuentra coincidencia después de cinco candidatos',async()=>{
 const calls=[];const r=await searchPublicEmail('github','a@example.org',{settings:{emailLimit:10},req:async url=>{
 calls.push(url);const u=new URL(url);
 if(u.pathname==='/search/users')return response({total_count:6,items:u.searchParams.get('page')==='1'?Array.from({length:5},(_,i)=>({login:'u'+i})):[{login:'target'}]},200,url);
 return response({login:u.pathname.split('/').pop(),email:url.endsWith('/target')?'a@example.org':null,html_url:'https://github.com/target'},200,url);
 }});
 assert.equal(r.status,'found');assert.equal(r.coverage.checked,6);assert.equal(r.coverage.complete,true);assert.equal(r.proofs.length,1);assert.ok(calls.some(x=>x.includes('page=2')));
});
test('Límite e interrupciones conservan positivos y señalan cobertura parcial',async()=>{
 const r=await searchPublicEmail('github','a@example.org',{settings:{emailLimit:5},req:async url=>response(url.includes('/search/')?{total_count:100,items:Array.from({length:5},(_,i)=>({login:'u'+i}))}:{login:'u0',email:'a@example.org'},200,url)});
 assert.equal(r.status,'found');assert.equal(r.coverage.complete,false);assert.equal(r.coverage.checked,5);
 assert.equal(emailBudget({emailLimit:999}),30);
});
test('GitLab comprueba correo exacto y conserva evidencia',async()=>{
 const r=await searchPublicEmail('gitlab','a@example.org',{req:async url=>response(url.includes('?')?[{id:1}]:{username:'demo',public_email:'a@example.org',web_url:'https://gitlab.com/demo'},200,url)});
 assert.equal(r.status,'found');assert.equal(r.evidenceType,'Correo público exacto');assert.equal(r.proofs[0].url,'https://gitlab.com/api/v4/users/1');
});
test('Microsoft 365 nunca confirma buzón por autodescubrimiento',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-m365');
 assert.equal((await s.check('a@example.org',{req:async()=>response({Url:'https://outlook.office365.com/service'})})).status,'info');
 assert.equal((await s.check('a@example.org',{req:async()=>response({},404)})).status,'unknown');
});
test('Registro bloqueado no se acepta aunque el JSON contenga true',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-firefox');
 await assert.rejects(s.check('a@example.org',{req:async()=>response({exists:true},403)}),/403/);
 const r=await s.check('a@example.org',{req:async()=>response({exists:true})});assert.equal(r.evidenceType,'Indicio de registro');
});
test('DNS SERVFAIL y Null MX se distinguen',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-domain');
 assert.equal((await s.check('a@example.org',{req:async()=>response({Status:2})})).status,'unknown');
 const r=await s.check('a@example.org',{req:async()=>response({Status:0,Answer:[{type:15,data:'0 .'}]})});assert.match(r.profile.bio,/Null MX/);assert.equal(r.status,'info');
});
test('Menciones manuales exigen correo exacto y URL válida',()=>{
 assert.equal(validateMention('a@example.org','https://example.org','Contacto: a@example.org').email,'a@example.org');
 assert.throws(()=>validateMention('a@example.org','javascript:alert(1)','a@example.org'));
 assert.throws(()=>validateMention('a@example.org','https://example.org','za@example.org'));
 assert.throws(()=>validateMention('a@example.org','https://example.org','a@example.org.es'));
});
test('Los datos DNS se mantienen en la ficha del motor',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({Status:0,Answer:[{type:15,data:'10 mail.example.org.'}]}),{status:200});
 state.session=newSession();state.controller=new AbortController();state.settings={...state.settings,avatars:false,disabled:allSources().filter(x=>x.id!=='e-domain').map(x=>x.id)};
 try{const q=await runQuery({type:'email',value:'a@example.org'},'test');assert.equal(q.results[0].status,'info');assert.ok(q.results[0].profile);assert.equal(q.results[0].pivots.length,0);}finally{globalThis.fetch=original;}
});
import {buildCsvEntities,buildCsvRelations,profileFields} from '../js/report.js';
test('Exportaciones diferencian correo publicado y mención manual',()=>{
 state.session=newSession();state.session.queries=[{id:'Q1',type:'email',value:'a@example.org',results:[
 {source:'e-github-users',name:'GitHub',query:'Q1',status:'found',evidenceType:'Correo público exacto',basis:'Campo público exacto',profile:{url:'https://github.com/demo',emails:['a@example.org']}},
 {source:'manual-1',name:'Mención manual',query:'Q1',status:'info',manual:true,evidenceType:'Fragmento aportado manualmente',profile:{url:'https://example.org',bio:'Contacto a@example.org'}}]}];
 assert.match(buildCsvEntities(),/tipo_evidencia/);assert.match(buildCsvEntities(),/Contacto a@example.org/);
 assert.match(buildCsvRelations(),/publica_correo/);assert.doesNotMatch(buildCsvRelations(),/registrado_en/);
 assert.ok(profileFields({}, {evidenceType:'Infraestructura'}).some(([k,v])=>k==='Tipo de evidencia'&&v==='Infraestructura'));
});
import {providerRows,requestProvider,ENDPOINT} from '../js/enrichment.js';
test('Proveedor: normaliza campos y distingue negativos sin confirmar identidad',()=>{
 const rows=providerRows([{module:'demo',spec_format:[{key:'username',value:'demo'},{key:'profile_url',value:'https://example.org/demo'}],data:{registered:true,email:'a@example.org',password:'secret'}},{module:'absent',data:{registered:false}}]);
 assert.equal(rows[0].profile.username,'demo');assert.equal(rows[0].profile.extra.password,undefined);assert.equal(rows[1].negative,true);
 assert.throws(()=>providerRows({error:'bad'}));assert.throws(()=>providerRows([null]));
 assert.equal(providerRows([{module:'badurl',data:{url:'javascript:alert(1)'}}])[0].profile.url,null);
});
test('Proveedor: POST explícito, sin premium ni reintentos, clave solo en cabecera',async()=>{
 let captured;const result=await requestProvider('a@example.org','test-key',{req:async(url,opts)=>{captured={url,...opts};return response([{module:'demo',data:{registered:true}}]);}});
 assert.equal(captured.url,ENDPOINT);assert.equal(captured.method,'POST');assert.equal(captured.noRetry,true);
 assert.equal(captured.headers['api-key'],'test-key');assert.ok(!captured.body.includes('test-key'));
 assert.equal(JSON.parse(captured.body).premium,false);assert.equal(result.rows.length,1);
});
test('Proveedor: créditos o clave inválida no producen resultados',async()=>{
 for(const code of [401,402,403,429,500])await assert.rejects(requestProvider('a@example.org','key',{req:async()=>response({},code)}));
});
test('npm exige correo exacto en mantenedores, no en el nombre del paquete',async()=>{
 const s=SOURCES_EMAIL.find(s=>s.id==='e-npm');
 const ctx=email=>({req:async()=>response({objects:[{package:{name:'demo',maintainers:[{username:'demo',email}],links:{npm:'https://www.npmjs.com/package/demo'}}}]})});
 assert.equal((await s.check('a@example.org',ctx('b@example.org'))).status,'unknown');
 const r=await s.check('a@example.org',ctx('a@example.org'));assert.equal(r.status,'found');assert.equal(r.evidenceType,'Mención pública autodeclarada');
});
test('Alias derivado no eleva confianza respecto al correo',()=>{
 state.session=newSession();state.session.queries=[{id:'Q1',type:'username',value:'demo',origin:'Alias derivado del correo',results:[{source:'github',name:'GitHub',query:'Q1',status:'found',profile:{username:'demo'}}]}];
 computeConfidence();assert.equal(state.session.queries[0].results[0].confidence,'baja');assert.match(state.session.queries[0].results[0].why[0],/hipótesis/);
});

/* ---------- 0.8.0: Google, Facebook, X, fotos y ZIP ---------- */
import {parseGooglePeople,googlePhotoHiRes,GOOGLE_SOURCE} from '../js/google.js';
import {facebookParse,xTabParse} from '../js/social.js';
import {zipStore,crc32} from '../js/zip.js';
import {photoItems,activeSources} from '../js/engine.js';
const GJ={people:{'111':{personId:'111',metadata:{bestDisplayName:{displayName:'Ana Pérez'},identityInfo:{sourceIds:[{container:'PROFILE',id:'111222333444555666777',lastUpdated:'2024-03-01T10:00:00.000Z'}]}},
 photo:[{url:'https://lh3.googleusercontent.com/a-/ABC=s100'}],coverPhoto:[{imageUrl:'https://lh3.googleusercontent.com/cover1'}],inAppReachability:[{appType:'BABEL',status:'REACHABLE'}]}},
 matches:[{lookupId:'ana@example.org',personId:['111']}]};
test('Google: nombre, foto grande, portada y GAIA ID',()=>{
 const p=parseGooglePeople(GJ,'ana@example.org');
 assert.equal(p.displayName,'Ana Pérez');assert.equal(p.avatar,'https://lh3.googleusercontent.com/a-/ABC=s512');
 assert.equal(p.banner,'https://lh3.googleusercontent.com/cover1');assert.equal(p.extra['GAIA ID'],'111222333444555666777');
 assert.match(p.url,/maps\/contrib\/111222333444555666777/);assert.deepEqual(p.emails,['ana@example.org']);
 assert.equal(parseGooglePeople({},'ana@example.org'),null);
 assert.equal(googlePhotoHiRes('https://lh3.googleusercontent.com/a-/X'),'https://lh3.googleusercontent.com/a-/X=s512');
});
test('Google: foto por defecto no se usa como avatar',()=>{
 const j=structuredClone(GJ);j.people['111'].photo[0].isDefault=true;
 const p=parseGooglePeople(j,'ana@example.org');assert.equal(p.avatar,null);assert.match(p.extra['Foto por defecto'],/^Sí/);
});
test('Google: sin sesión, rechazo y ausencia',async()=>{
 const run=res=>GOOGLE_SOURCE.check('ana@example.org',{bridge:async()=>res});
 assert.equal((await run({ok:false,error:'nosession'})).status,'unknown');
 assert.equal((await run({ok:true,status:403,json:()=>null})).status,'unknown');
 assert.equal((await run({ok:true,status:200,json:()=>({})})).status,'notfound');
 const r=await run({ok:true,status:200,json:()=>GJ});assert.equal(r.status,'found');assert.equal(r.profile.displayName,'Ana Pérez');
});
test('Google es opcional y está desactivado por defecto',()=>{
 const saved={...state.settings};
 try{state.settings={...state.settings,disabled:[],google:false};assert.ok(!activeSources('email').some(s=>s.id==='e-google'));
 state.settings.google=true;assert.ok(activeSources('email').some(s=>s.id==='e-google'));}finally{state.settings=saved;}
});
const FB=`<html><head><title>Ana Pérez | Facebook</title><meta property="og:title" content="Ana Pérez"><meta property="og:url" content="https://www.facebook.com/ana.perez.77"><meta property="og:image" content="https://scontent.xx.fbcdn.net/v/p.jpg"><meta property="og:description" content="Ana Pérez is on Facebook. Join Facebook to connect"><meta property="al:android:url" content="fb://profile/100012345678"></head></html>`;
test('Facebook: perfil, ID numérico y foto; alias distinto o muro quedan indeterminados',()=>{
 const r=facebookParse(FB,'https://www.facebook.com/ana.perez.77','ana.perez.77');
 assert.equal(r.status,'found');assert.equal(r.profile.displayName,'Ana Pérez');assert.equal(r.profile.extra['ID numérico'],'100012345678');
 assert.equal(r.profile.avatar,'https://scontent.xx.fbcdn.net/v/p.jpg');assert.equal(r.profile.bio,null);
 assert.equal(facebookParse(FB,'https://www.facebook.com/ana.perez.77','otra.persona').status,'unknown');
 assert.equal(facebookParse('<title>Facebook – log in or sign up</title>','https://www.facebook.com/login/?next=x','ana.perez.77').status,'unknown');
 assert.equal(facebookParse('<title>Facebook</title><div>This content isn\'t available right now</div>','https://www.facebook.com/zqabc','zqabcdef').status,'notfound');
});
test('Facebook en pestaña no exige el alias en el título',()=>{
 const s=SOURCES_USER.find(s=>s.id==='facebook');
 assert.equal(tabParse(s,{url:'https://www.facebook.com/ana.perez.77',title:'(3) Ana Pérez | Facebook',html:FB},'ana.perez.77').status,'found');
 assert.equal(tabParse(s,{url:'https://evil.example/ana.perez.77',title:'Ana Pérez | Facebook',html:FB},'ana.perez.77').status,'unknown');
});
const XH=`<a href="/demo_user/header_photo"><img src="https://pbs.twimg.com/profile_banners/123456789/1700000000/1500x500"></a><a href="/demo_user/photo"><img src="https://pbs.twimg.com/profile_images/1/av_normal.jpg"></a><div data-testid="UserDescription"><span>Hola mundo</span></div></div>`;
test('X en pestaña: nombre, foto 400x400, portada e ID; otro alias o inexistente',()=>{
 const s=SOURCES_USER.find(s=>s.id==='x');
 const r=tabParse(s,{url:'https://x.com/demo_user',title:'Demo User (@demo_user) / X',html:XH},'demo_user');
 assert.equal(r.status,'found');assert.equal(r.profile.displayName,'Demo User');
 assert.equal(r.profile.avatar,'https://pbs.twimg.com/profile_images/1/av_400x400.jpg');assert.equal(r.profile.extra['ID numérico (de la portada)'],'123456789');
 assert.equal(xTabParse({title:'Other (@other) / X',html:''},'demo_user').status,'unknown');
 assert.equal(tabParse(s,{url:'https://x.com/zqabc',title:'Profile / X',html:'<span>This account doesn’t exist</span>'},'zqabc').status,'notfound');
});
test('Fotos: avatares y portadas sin duplicados; ZIP válido',()=>{
 state.session=newSession();
 const a={source:'a',name:'A',status:'found',query:'Q1',profile:{avatar:'https://img.example/1.jpg',banner:'https://img.example/b.jpg'}};
 const b={source:'b',name:'B',status:'found',query:'Q1',profile:{avatar:'https://img.example/1.jpg'}};
 state.session.queries=[{id:'Q1',type:'username',value:'demo',results:[a,b,{source:'c',status:'notfound',query:'Q1'}]}];
 const items=photoItems();assert.equal(items.length,2);assert.deepEqual(items[0].alsoIn,['B (Q1)']);
 assert.equal(crc32(new TextEncoder().encode('123456789')),0xCBF43926);
 const z=zipStore([{name:'a.txt',bytes:'hola'}]);
 assert.equal(new DataView(z.buffer).getUint32(0,true),0x04034b50);assert.equal(new DataView(z.buffer).getUint32(z.length-22,true),0x06054b50);
});

/* ---------- 0.8.1: Instagram con comprobación de la página del perfil ---------- */
import {instagramPageParse} from '../js/social.js';
const IGP=`<html><head><title>Instagram</title><meta property="og:title" content="Ana Pérez (@ana.perez) • Instagram photos and videos"><meta property="og:description" content="1,234 Followers, 56 Following, 78 Posts - See Instagram photos and videos from Ana Pérez (@ana.perez)"><meta property="og:image" content="https://scontent.cdninstagram.com/p.jpg"></head><body>"page_id":"profilePage_987654321"</body></html>`;
test('Instagram: si la API dice 404 pero la página muestra el perfil, se encuentra',async()=>{
 const s=SOURCES_USER.find(s=>s.id==='instagram');
 const ctx={req:async url=>url.includes('/api/')?{status:404,json:()=>null,text:'',url}:{status:200,text:IGP,url,json:()=>null}};
 const r=await s.check('ana.perez',ctx);
 assert.equal(r.status,'found');assert.equal(r.profile.displayName,'Ana Pérez');assert.equal(r.profile.extra['ID numérico'],'987654321');
 assert.equal(r.profile.extra['Seguidores (texto)'],'1,234');assert.equal(r.profile.avatar,'https://scontent.cdninstagram.com/p.jpg');
});
test('Instagram: user:null de la API no basta para «no encontrado»',async()=>{
 const s=SOURCES_USER.find(s=>s.id==='instagram');
 const shell={status:200,text:'<title>Instagram</title>',url:'https://www.instagram.com/ana.perez/',json:()=>null};
 assert.equal((await s.check('ana.perez',{req:async url=>url.includes('/api/')?{status:401,json:()=>({}),url}:shell})).status,'unknown');
 assert.equal((await s.check('zqabc',{req:async url=>url.includes('/api/')?{status:404,json:()=>null,url}:{status:404,text:'',url,json:()=>null}})).status,'notfound');
 assert.equal((await s.check('zqabc',{req:async url=>url.includes('/api/')?{status:429,json:()=>null,url}:{status:404,text:'',url,json:()=>null}})).status,'unknown');
 assert.equal(instagramPageParse(IGP,'https://www.instagram.com/ana.perez/','otra').status,'unknown');
});
test('Instagram en pestaña: título renderizado y página inexistente',()=>{
 const s=SOURCES_USER.find(s=>s.id==='instagram');
 assert.equal(tabParse(s,{url:'https://www.instagram.com/ana.perez/',title:'Ana Pérez (@ana.perez) • Instagram photos and videos',html:'<title>x</title>'},'ana.perez').status,'found');
 assert.equal(tabParse(s,{url:'https://www.instagram.com/zqabc/',title:'Page not found • Instagram',html:''},'zqabc').status,'notfound');
 assert.equal(tabParse(s,{url:'https://www.instagram.com/accounts/login/?next=x',title:'Login • Instagram',html:''},'ana.perez').status,'unknown');
});

/* ---------- 0.9.0: fuentes nuevas, comprobación manual, capturas y exportación ---------- */
import {md5,isFreemail} from '../js/util.js';
import {txtInsights} from '../js/sources-extra.js';
import {applyVerdict,undoVerdict,matchCapture,readCapture,addManualFinding,setManualCheck,normProfileUrl,registerCapture,originOf} from '../js/manual.js';
import {buildTxt,buildCsvManual,buildCsvCaptures,reportModel} from '../js/report.js';
import {isBlocked} from '../js/engine.js';
const E=id=>SOURCES_EMAIL.find(s=>s.id===id), Us=id=>SOURCES_USER.find(s=>s.id===id);
const route=map=>({settings:{},req:async(url,opts={})=>{for(const [k,v] of map){if(url.includes(k)){const r=typeof v==='function'?v(url,opts):v;return {url,ts:'2026-01-01T00:00:00Z',sha256:'x',...r,json:()=>{try{return JSON.parse(r.text)}catch{return null}}};}}return {url,status:404,text:'',json:()=>null};}});
const J=(o,status=200)=>({status,text:typeof o==='string'?o:JSON.stringify(o)});
const PGP=`-----BEGIN PGP PUBLIC KEY BLOCK-----
Comment: prueba

xjMEZVPxABYJKwYBBAHaRw8BAQdAAAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBka
GxwdHh/NIkFuYSBQw6lyZXogPGFuYS5wZXJlekBleGFtcGxlLm9yZz4=
=AbCd
-----END PGP PUBLIC KEY BLOCK-----`;

test('0.9 · MD5 para Gravatar heredado y lista de correo gratuito',()=>{
 assert.equal(md5(''),'d41d8cd98f00b204e9800998ecf8427e');assert.equal(md5('The quick brown fox jumps over the lazy dog'),'9e107d9d372bb6826bd81d3542a419d6');
 assert.ok(isFreemail('gmail.com'));assert.ok(isFreemail('mailinator.com'));assert.ok(!isFreemail('guardiacivil.es'));
});
test('0.9 · Gravatar por correo: perfil heredado aporta cuentas verificadas y alias',async()=>{
 const legacy={entry:[{preferredUsername:'anaperez',displayName:'Ana P.',currentLocation:'Madrid',accounts:[{shortname:'twitter',domain:'twitter.com',username:'ana_p',url:'https://twitter.com/ana_p'}]}]};
 const r=await E('e-gravatar').check('Ana.Perez@example.org',route([['api.gravatar.com',J({},404)],['gravatar.com/'+md5('ana.perez@example.org')+'.json',J(legacy)]]));
 assert.equal(r.status,'found');assert.equal(r.profile.location,'Madrid');assert.equal(r.profile.extra['Hash MD5'],md5('ana.perez@example.org'));
 assert.ok(r.profile.handles.some(h=>h.handle==='ana_p'));assert.ok(r.profile.handles.some(h=>h.platform==='Gravatar'&&h.handle==='anaperez'));
 assert.equal(r.evidenceType,'Perfil Gravatar asociado al correo');assert.equal(r.proofs.length,1);
 assert.equal((await E('e-gravatar').check('a@example.org',route([['api.gravatar.com',J({},404)]]))).status,'notfound');
});
test('0.9 · keys.openpgp.org: correo verificado, huella y fecha de la clave',async()=>{
 const r=await E('e-openpgp').check('ana.perez@example.org',route([['keys.openpgp.org',{status:200,text:PGP}]]));
 assert.equal(r.status,'found');assert.equal(r.evidenceType,'Correo verificado por el directorio de claves');
 assert.equal(r.profile.extra['Huella (fingerprint)'],'F2EE5066A29BC8096452A62286CB25BAD4B65A0C');assert.equal(r.profile.created,'2023-11-14T22:13:20.000Z');
 assert.equal(r.profile.displayName,'Ana Pérez');assert.deepEqual(r.profile.emails,['ana.perez@example.org']);
 assert.equal((await E('e-openpgp').check('x@example.org',route([]))).status,'notfound');
});
test('0.9 · Microsoft: cuenta personal, ausencia, limitación y bloqueo',async()=>{
 const s=E('e-microsoft');
 const r=await s.check('a@example.org',route([['microsoftonline',J({IfExistsResult:5,ThrottleStatus:0,EstsProperties:{DomainType:2},Credentials:{HasPassword:true}})]]));
 assert.equal(r.status,'found');assert.match(r.profile.extra['Clase de cuenta'],/Personal/);assert.equal(r.evidenceType,'Indicio de registro');
 assert.equal((await s.check('a@example.org',route([['microsoftonline',J({IfExistsResult:1})]]))).status,'notfound');
 assert.equal((await s.check('a@example.org',route([['microsoftonline',J({IfExistsResult:0,ThrottleStatus:1})]]))).status,'unknown');
 await assert.rejects(s.check('a@example.org',route([['microsoftonline',J({IfExistsResult:0},429)]])),/429/);
});
test('0.9 · Adobe, Chess.com, LastPass y Mail.ru interpretan solo respuestas explícitas',async()=>{
 assert.equal((await E('e-adobe').check('a@example.org',route([['adobe.com',J([{type:'individual',status:{code:'active'}}])]]))).status,'found');
 assert.equal((await E('e-adobe').check('a@example.org',route([['adobe.com',J([])]]))).status,'notfound');
 assert.equal((await E('e-chesscom').check('a@example.org',route([['chess.com',J({isEmailAvailable:false})]]))).status,'found');
 assert.equal((await E('e-lastpass').check('a@example.org',route([['lastpass.com',{status:200,text:'ok'}]]))).status,'notfound');
 assert.equal((await E('e-lastpass').check('a@example.org',route([['lastpass.com',{status:200,text:'<html>'}]]))).status,'unknown');
 assert.ok(E('e-mailru').valid.test('x@mail.ru'));assert.ok(!E('e-mailru').valid.test('x@gmail.com'));
});
test('0.9 · Filtraciones e infostealers: inteligencia de terceros, sin contraseñas y desactivadas por defecto',async()=>{
 const xr=await E('e-xposedornot').check('a@example.org',route([['check-email',J({breaches:[['Adobe','LinkedIn']]})],['breach-analytics',J({ExposedBreaches:{breaches_details:[{breach:'Adobe',xposed_date:'2013',domain:'adobe.com',xposed_data:'Email addresses;Passwords'}]}})]]));
 assert.equal(xr.status,'info');assert.equal(xr.evidenceType,'Exposición en filtraciones');assert.match(xr.profile.bio,/Adobe, LinkedIn/);assert.equal(xr.profile.created,'2013-01-01');
 assert.equal((await E('e-xposedornot').check('a@example.org',route([['check-email',J({Error:'Not found'},404)]]))).status,'notfound');
 const hr=await E('e-hudsonrock').check('a@example.org',route([['hudsonrock',J({message:'This email address is associated with a computer that was infected',stealers:[{date_compromised:'2024-02-01T00:00:00.000Z',stealer_family:'RedLine',computer_name:'DESKTOP-1',top_passwords:['s3cr3t****'],top_logins:['a***@example.org']}],total_user_services:4})]]));
 assert.equal(hr.status,'info');assert.equal(hr.evidenceType,'Exposición en infostealer');assert.doesNotMatch(JSON.stringify(hr),/s3cr3t/);assert.match(hr.profile.extra['Equipo 1'],/RedLine/);
 assert.equal((await E('e-leakcheck').check('a@example.org',route([['leakcheck',J({success:true,found:2,fields:['username'],sources:[{name:'Canva.com',date:'2019-05'}]})]]))).status,'info');
 assert.equal((await E('e-leakcheck').check('a@example.org',route([['leakcheck',J({success:false,error:'Not found'})]]))).status,'notfound');
 const saved={...state.settings};
 try{state.settings={...state.settings,disabled:[],leaks:false};assert.ok(!activeSources('email').some(s=>s.leaks));assert.ok(!activeSources('username').some(s=>s.leaks));
 state.settings.leaks=true;assert.ok(activeSources('email').some(s=>s.id==='e-hudsonrock'));assert.ok(activeSources('username').some(s=>s.id==='hudsonrock'));}finally{state.settings=saved;}
});
test('0.9 · Dominio: RDAP omite correo gratuito y marca dominios recientes; TXT revela servicios',async()=>{
 assert.equal((await E('e-rdap').check('a@gmail.com',route([]))).status,'na');
 const recent=new Date(Date.now()-20*86400000).toISOString();
 const r=await E('e-rdap').check('a@example.org',route([['rdap.org',J({ldhName:'EXAMPLE.ORG',events:[{eventAction:'registration',eventDate:recent}],entities:[{roles:['registrar'],vcardArray:['vcard',[['fn',{},'text','Registrador SA']]]}]})]]));
 assert.equal(r.status,'info');assert.equal(r.profile.extra['Dominio reciente (<180 días)'],'Sí');assert.equal(r.profile.extra['Registrador'],'Registrador SA');
 const t=txtInsights(['"v=spf1 include:_spf.google.com include:mailgun.org ~all"','"MS=ms12345678"','"facebook-domain-verification=abc"']);
 assert.deepEqual(t.includes,['_spf.google.com','mailgun.org']);assert.ok(t.services.includes('Microsoft 365'));assert.ok(t.services.includes('Meta / Facebook Business'));
 const d=await E('e-domain').check('a@example.org',route([['type=MX',J({Status:0,Answer:[{type:15,data:'10 mx.example.org.'}]})],['_dmarc',J({Status:0,Answer:[{type:16,data:'"v=DMARC1; p=reject"'}]})],['type=TXT',J({Status:0,Answer:[{type:16,data:'"MS=ms1"'}]})]]));
 assert.equal(d.status,'info');assert.equal(d.profile.extra['Servicios verificados (TXT)'],'Microsoft 365');assert.match(d.profile.extra['DMARC'],/p=reject/);
});
test('0.9 · Usuario: Wikimedia, Revolut, Discord, Mixcloud y Wayback',async()=>{
 const w=await Us('wikimedia').check('Demo_user',route([['meta.wikimedia.org',J({query:{globaluserinfo:{name:'Demo user',home:'eswiki',registration:'2012-03-04T00:00:00Z',editcount:42,merged:[{wiki:'eswiki',url:'https://es.wikipedia.org',editcount:40}]}}})]]));
 assert.equal(w.status,'found');assert.equal(w.profile.username,'Demo_user');assert.match(w.profile.url,/es\.wikipedia\.org\/wiki\/User:Demo_user/);
 assert.equal((await Us('wikimedia').check('zq',route([['meta.wikimedia.org',J({query:{globaluserinfo:{missing:''}}})]]))).status,'notfound');
 const rv=await Us('revolut').check('demouser',route([['revolut.me',J({firstName:'Ana',lastName:'P.',username:'demouser',avatar:'https://img.revolut.example/a.jpg'})]]));
 assert.equal(rv.status,'found');assert.equal(rv.profile.displayName,'Ana P.');
 assert.equal((await Us('discord').check('demouser',route([['discord.com',J({taken:true})]]))).status,'found');
 assert.equal((await Us('discord').check('demouser',route([['discord.com',J({taken:false})]]))).status,'notfound');
 assert.equal((await Us('mixcloud').check('demouser',route([['api.mixcloud.com',J({username:'demouser',name:'Demo',city:'Bilbao'})]]))).profile.location,'Bilbao');
 const wb=await Us('wayback').check('demouser',route([['twitter.com',J({archived_snapshots:{closest:{available:true,status:'200',timestamp:'20150301000000',url:'http://web.archive.org/web/20150301000000/https://twitter.com/demouser'}}})],['archive.org',J({archived_snapshots:{}})]]));
 assert.equal(wb.status,'info');assert.equal(wb.profile.created,'2015-03-01');assert.ok(Object.values(wb.profile.extra).some(v=>/^https:\/\/web\.archive\.org/.test(v||'')));
});
test('0.9 · TikTok recurre a oEmbed si la página está bloqueada',async()=>{
 const s=Us('tiktok');
 const ok=await s.check('demo.user',route([['/oembed',J({author_url:'https://www.tiktok.com/@demo.user',author_name:'Demo'})],['tiktok.com/@',{status:403,text:''}]]));
 assert.equal(ok.status,'found');assert.equal(ok.profile.displayName,'Demo');
 assert.equal((await s.check('demo.user',route([['/oembed',J({author_url:'https://www.tiktok.com/@otra'})],['tiktok.com/@',{status:403,text:''}]]))).status,'unknown');
});
test('0.9 · Snapchat lee __NEXT_DATA__',async()=>{
 const html=`<title>Demo (@demouser) | Snapchat</title><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props:{pageProps:{userProfile:{$case:'publicProfileInfo',publicProfileInfo:{username:'demouser',title:'Demo Snap',bio:'hola',subscriberCount:'1200',snapcodeImageUrl:'https://app.snapchat.com/web/deeplink/snapcode?username=demouser'}}}}})}</script>`;
 const r=await Us('snapchat').check('demouser',{req:async url=>({status:200,url,text:html,redirected:false})});
 assert.equal(r.status,'found');assert.equal(r.profile.displayName,'Demo Snap');assert.equal(r.profile.followers,'1200');
});
test('0.9 · Valoración manual: conserva el resultado automático, deja traza y se puede deshacer',()=>{
 state.session=newSession();
 const r={source:'instagram',name:'Instagram',cat:'Redes sociales',status:'unknown',reason:'HTTP 429',query:'Q1',profileUrl:'https://www.instagram.com/demo/'};
 state.session.queries=[{id:'Q1',type:'username',value:'demo',results:[r]}];
 const nr=applyVerdict(r,{verdict:'found',note:'Visto con cuenta de investigación'});
 assert.equal(nr.status,'found');assert.equal(nr.autoResult.status,'unknown');assert.equal(nr.manualVerdict.note,'Visto con cuenta de investigación');
 assert.equal(nr.evidenceType,'Comprobación manual del investigador');assert.equal(originOf(nr),'manual');
 assert.equal(state.session.trace.at(-1).method,'MANUAL');assert.ok(!isBlocked(nr));
 assert.match(buildTxt(new Date().toISOString(),{},false),/E\. COMPROBACIONES DEL INVESTIGADOR[\s\S]*Visto con cuenta de investigación/);
 assert.match(buildCsvEntities(),/manual;Existe;Visto con cuenta/);
 const back=undoVerdict(nr);assert.equal(back.status,'unknown');assert.equal(back.reason,'HTTP 429');assert.equal(back.manualVerdict,undefined);
 assert.throws(()=>applyVerdict(back,{verdict:'tal vez'}));
});
const IGPAGE=`<html><head><title>Ana Pérez (@demo) • Instagram photos and videos</title><meta property="og:title" content="Ana Pérez (@demo) • Instagram photos and videos"><meta property="og:image" content="https://scontent.cdninstagram.com/p.jpg"></head></html>`;
test('0.9 · Captura: se empareja con el perfil pendiente, se lee y se aplica con su hash',()=>{
 state.session=newSession();
 const r={source:'instagram',name:'Instagram',cat:'Redes sociales',status:'unknown',reason:'HTTP 429',query:'Q1',profileUrl:'https://www.instagram.com/demo/'};
 const other={source:'github',name:'GitHub',status:'notfound',query:'Q1',profileUrl:'https://github.com/demo'};
 state.session.queries=[{id:'Q1',type:'username',value:'demo',results:[r,other]}];
 const cap={id:'C-1',ts:'2026-12-10T20:00:00.000Z',url:'https://instagram.com/demo',title:'Ana Pérez (@demo) • Instagram photos and videos',html:IGPAGE,sha256Html:'a'.repeat(64),sha256Img:'b'.repeat(64),via:'menú contextual'};
 registerCapture(cap);assert.equal(state.session.captures.length,1);assert.equal(state.session.captures[0].html,undefined);
 const m=matchCapture(cap);assert.equal(m[0].r,r);assert.equal(m.length,1);
 const prop=readCapture(cap,m[0]);assert.equal(prop.status,'found');assert.equal(prop.profile.displayName,'Ana Pérez');
 const nr=applyVerdict(r,{verdict:'found',capture:cap,profile:prop.profile});
 assert.equal(nr.captureId,'C-1');assert.equal(nr.responseSha256,'a'.repeat(64));assert.equal(originOf(nr),'capture');assert.equal(state.session.captures[0].status,'aplicada');
 assert.equal(nr.evidence.body,IGPAGE);
 assert.match(buildCsvCaptures(),/C-1;2026-12-10T20:00:00.000Z;menú contextual;aplicada/);
 assert.match(buildTxt(new Date().toISOString(),{},false),/F\. CAPTURAS DE PÁGINA APORTADAS[\s\S]*SHA-256 imagen: b{64}/);
 const ser=JSON.stringify(serializeSession());assert.doesNotMatch(ser,/Instagram photos and videos<\/title>/);
});
test('0.9 · Búsquedas manuales y hallazgos aportados figuran en las exportaciones',()=>{
 state.session=newSession();state.session.queries=[{id:'Q1',type:'email',value:'a@example.org',results:[]}];
 setManualCheck('Q1','Google (literal)','https://www.google.com/search?q=x','abierto');
 const c=setManualCheck('Q1','Google (literal)',null,'sin_resultado','nada relevante');assert.ok(c.opened);assert.equal(c.status,'sin_resultado');
 const f=addManualFinding('Q1',{title:'Milanuncios',url:'https://www.milanuncios.com/anuncio/1',note:'Anuncio con el correo',via:'Búsqueda manual «Google»'});
 assert.equal(f.status,'info');assert.equal(originOf(f),'manual');
 assert.throws(()=>addManualFinding('Q1',{url:'javascript:alert(1)'}));
 const csv=buildCsvManual();assert.match(csv,/busqueda_manual;Q1;a@example.org;Google \(literal\);Revisado · sin resultados;nada relevante/);
 assert.equal(reportModel().checks.length,1);
});
test('0.9 · Normalización de URL de perfil para emparejar capturas',()=>{
 assert.equal(normProfileUrl('https://www.instagram.com/Demo/'),normProfileUrl('https://instagram.com/demo'));
 assert.equal(normProfileUrl('https://forocoches.com/foro/member.php?username=Pepe&x=1'),'forocoches.com/foro/member.php?username=pepe');
 assert.notEqual(normProfileUrl('https://x.com/demo'),normProfileUrl('https://x.com/demo2'));
});
test('0.9 · Fuentes sin perfil navegable no se ofrecen para verificar en pestaña',()=>{
 state.session=newSession();state.session.queries=[{id:'Q1',type:'username',value:'demo',results:[]}];
 assert.ok(!isBlocked({source:'hudsonrock',status:'unknown',reason:'HTTP 403',query:'Q1',profileUrl:'https://www.hudsonrock.com/free-tools'}));
 assert.ok(isBlocked({source:'instagram',status:'unknown',reason:'HTTP 403',query:'Q1',profileUrl:'https://www.instagram.com/demo/'}));
 const ids=allSources().map(s=>s.id);assert.equal(new Set(ids).size,ids.length);
 assert.ok(SOURCES_USER.length>=100);assert.ok(SOURCES_EMAIL.length>=27);
});

/* ---------- 0.10.0: Instagram como RASTRO Social-ID, consultas dentro de la plataforma, correo y fuentes de España ---------- */
import {confirmedAliases,sourceEnabled,runDiagnostic} from '../js/engine.js';
const withBridge=(ctx,fn)=>Object.assign(ctx,{bridge:async(msg,label)=>{const r=await fn(msg,label);const text=typeof r.text==='string'?r.text:JSON.stringify(r.body??{});return {ok:r.ok!==false,error:r.error,status:r.status??200,text,pageUrl:msg.site,json:()=>{try{return JSON.parse(text)}catch{return null}}};}});
const IGU={id:'4815162342',username:'demo.user',full_name:'Ana Pérez',biography:'bio',profile_pic_url_hd:'https://scontent.cdninstagram.com/hd.jpg',edge_followed_by:{count:1200},edge_follow:{count:80},edge_owner_to_timeline_media:{count:33},is_private:false,fbid:'1784'};

test('0.10 · Instagram directo: ficha completa con ID numérico',async()=>{
 const r=await Us('instagram').check('demo.user',route([['web_profile_info',J({data:{user:IGU}})]]));
 assert.equal(r.status,'found');assert.equal(r.profile.extra['ID numérico'],'4815162342');assert.equal(r.profile.followers,1200);assert.match(r.profile.extra['Método'],/web_profile_info/);
});
test('0.10 · Instagram dentro de instagram.com: users/{id}/info con sesión',async()=>{
 const ctx=withBridge(route([['web_profile_info',J({},401)]]),async msg=>{assert.equal(msg.probe,'igProfile');assert.deepEqual(msg.args,['demo.user',true]);return {body:{user:{pk:'4815162342',username:'demo.user',full_name:'Ana',follower_count:9,hd_profile_pic_url_info:{url:'https://scontent.cdninstagram.com/x.jpg'}},method:'users/{id}/info',loggedIn:true,steps:['www web_profile_info → HTTP 401','users/{id}/info → HTTP 200']}};});
 ctx.settings={siteTab:true};
 const r=await Us('instagram').check('demo.user',ctx);
 assert.equal(r.status,'found');assert.equal(r.profile.extra['ID numérico'],'4815162342');assert.equal(r.profile.avatar,'https://scontent.cdninstagram.com/x.jpg');assert.match(r.profile.extra['Método'],/con sesión/);
 const nf=withBridge(route([['web_profile_info',J({},401)]]),async()=>({body:{notFound:true,loggedIn:true,steps:['x']}}));nf.settings={siteTab:true};
 assert.equal((await Us('instagram').check('demo.user',nf)).status,'notfound');
});
test('0.10 · Instagram sin título en la página: se acepta por el par ID-usuario del HTML',async()=>{
 const html='<html><head><title>Instagram</title></head><script>{"id":"4815162342","username":"demo.user","is_private":true}</script></html>';
 const r=await Us('instagram').check('demo.user',route([['web_profile_info',J({},401)],['instagram.com/demo.user/',{status:200,text:html}]]));
 assert.equal(r.status,'found');assert.equal(r.profile.extra['ID numérico'],'4815162342');
 const u=await Us('instagram').check('demo.user',route([['web_profile_info',J({},401)],['instagram.com/demo.user/',{status:200,text:'<title>Instagram</title>'}]]));
 assert.equal(u.status,'unknown');assert.match(u.reason,/no ve la sesión de Instagram/);
});
test('0.10 · Correo en Instagram, Snapchat y Amazon dentro de la plataforma',async()=>{
 let seen;
 const ig=withBridge(route([]),async msg=>{seen=msg;return {text:JSON.stringify({errors:{email:[{code:'email_is_taken'}]},status:'ok'})};});
 assert.equal((await E('e-instagram').check('a@example.org',ig)).status,'found');
 assert.equal(seen.probe,'fetch');assert.deepEqual(seen.args[0].csrf,[['csrftoken','X-CSRFToken']]);assert.match(seen.site,/instagram\.com\/accounts\/emailsignup/);
 const ig2=withBridge(route([]),async()=>({text:JSON.stringify({errors:{username:[{code:'username_required'}]},status:'ok'})}));
 assert.equal((await E('e-instagram').check('a@example.org',ig2)).status,'notfound');
 const sn=withBridge(route([]),async()=>({text:JSON.stringify({hasSnapchat:true,hasBitmoji:false})}));
 assert.equal((await E('e-snapchat').check('a@example.org',sn)).status,'found');
 for (const [v,st] of [['exists','found'],['missing','notfound'],['challenge','unknown']]) {
  const am=withBridge(route([]),async msg=>{assert.equal(msg.probe,'amazonEmail');return {body:{verdict:v}};});
  assert.equal((await E('e-amazon').check('a@example.org',am)).status,st);
 }
});
test('0.10 · X por correo se repite dentro de x.com si la consulta directa falla',async()=>{
 const ctx=withBridge(route([['email_available',J({},403)]]),async msg=>({text:JSON.stringify({taken:true})}));
 ctx.settings={siteTab:true};
 const r=await E('e-x').check('a@example.org',ctx);
 assert.equal(r.status,'found');assert.match(r.profile.extra['Método'],/dentro de la web/);
 const off=route([['email_available',J({},403)]]);off.settings={siteTab:false};
 assert.equal((await E('e-x').check('a@example.org',off)).status,'unknown');
});
test('0.10 · Menciones en buscadores: solo fragmentos con el correo literal; Bing si Google pide verificación',async()=>{
 const calls=[];
 const ctx=withBridge(route([]),async msg=>{calls.push(msg.site);if(/google/.test(msg.site))return {body:{captcha:true}};return {body:{engine:'Bing',results:[{title:'CV Ana',url:'https://ejemplo.es/cv.pdf',snippet:'Contacto: a@example.org',exact:true},{title:'Otro',url:'https://otro.es',snippet:'nada',exact:false}]}};});
 const r=await E('e-mentions').check('a@example.org',ctx);
 assert.equal(r.status,'info');assert.equal(r.mentions.length,1);assert.match(r.profile.extra['Mención 1'],/ejemplo\.es\/cv\.pdf/);assert.equal(calls.length,2);
 const none=withBridge(route([]),async()=>({body:{results:[{title:'x',url:'https://x.es',snippet:'y',exact:false}]}}));
 assert.equal((await E('e-mentions').check('a@example.org',none)).status,'notfound');
});
test('0.10 · HIBP y Hunter: clave en cabecera (no en la URL ni en la trazabilidad) y desactivados sin clave',async()=>{
 const trace=[];const real=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{const u=String(url);
  if(u.includes('breachedaccount'))return new Response(JSON.stringify([{Name:'Canva',Title:'Canva',BreachDate:'2019-05-24',Domain:'canva.com',DataClasses:['Email addresses','Names']}]),{status:200});
  if(u.includes('pasteaccount'))return new Response('',{status:404});
  if(u.includes('hunter'))return new Response(JSON.stringify({data:{status:'valid',sources:[{domain:'ejemplo.es',uri:'https://ejemplo.es/equipo',extracted_on:'2024-01-01',last_seen_on:'2026-11-01',still_on_page:true}]}}),{status:200});
  return new Response('',{status:404});};
 try{
  const mk=()=>Object.assign(createRequester({trace,timeout:5000,signal:new AbortController().signal})('t','Q1'),{keys:{hibp:'SECRETO-HIBP',hunter:'SECRETO-HUNTER'},settings:{}});
  const h=await E('e-hibp').check('a@example.org',mk());assert.equal(h.status,'info');assert.match(h.profile.bio,/Canva \(2019\)/);
  const hu=await E('e-hunter').check('a@example.org',mk());assert.equal(hu.status,'info');assert.equal(hu.mentions[0].url,'https://ejemplo.es/equipo');
  assert.doesNotMatch(JSON.stringify(trace),/SECRETO/);
 }finally{globalThis.fetch=real;}
 const saved={settings:{...state.settings},keys:{...state.keys}};
 try{state.settings={...state.settings,disabled:[],siteTab:false,mentions:false};state.keys={};
  assert.ok(!sourceEnabled(E('e-hibp')));assert.ok(!sourceEnabled(E('e-instagram')));assert.ok(!sourceEnabled(Us('vinted')));assert.ok(!sourceEnabled(E('e-mentions')));
  state.keys={hibp:'k'};state.settings.siteTab=true;state.settings.mentions=true;
  assert.ok(sourceEnabled(E('e-hibp')));assert.ok(sourceEnabled(E('e-instagram')));assert.ok(sourceEnabled(E('e-mentions')));
  assert.doesNotMatch(JSON.stringify(serializeSession()),/"hibp"/);
 }finally{state.settings=saved.settings;state.keys=saved.keys;}
});
test('0.10 · Alias confirmados del correo (no los derivados) para buscarlos como usuario',()=>{
 state.session=newSession();
 const q={id:'Q1',type:'email',value:'ana@example.org',results:[{status:'found',name:'Gravatar',pivots:[{type:'username',value:'anaperez'},{type:'email',value:'x@y.es'}]},{status:'notfound',name:'X',pivots:[{type:'username',value:'nope'}]}]};
 state.session.queries=[q];
 assert.deepEqual(confirmedAliases(q),[{value:'anaperez',via:'Gravatar'}]);
});
test('0.10 · Fuentes de España: Rankia, Stripchat, Picsart, AniList, Tinder, Pornhub, PSN y Vinted',async()=>{
 const rk=await Us('rankia').check('burbujo',route([['rankia.com',{status:200,text:'<meta property="og:title" content="Burbujo - Rankia"><p>Burbujo Se registró el 07/05/2009 536 Publicaciones 97 Recomendaciones 12 Seguidores 2.092 Posición en Rankia</p>'}]]));
 assert.equal(rk.status,'found');assert.equal(rk.profile.created,'2009-05-07');assert.equal(rk.profile.posts,'536');
 assert.equal((await Us('rankia').check('zzq',route([]))).status,'notfound');
 assert.equal((await Us('stripchat').check('demo',route([['stripchat',{status:400,text:'{"error":"This username already exists"}'}]]))).status,'found');
 assert.equal((await Us('stripchat').check('demo',route([['stripchat',{status:200,text:'[]'}]]))).status,'notfound');
 assert.equal((await Us('picsart').check('demo',route([['picsart',J({status:'success',username:'demo',name:'Demo',followers_count:3})]]))).profile.followers,3);
 assert.equal((await Us('anilist').check('demo',route([['anilist',J({data:{User:null},errors:[{status:404}]})]]))).status,'notfound');
 assert.equal((await Us('tinder').check('demo',route([['tinder.com',{status:200,text:'<title>Ana (@demo) | Tinder</title>'}]]))).profile.displayName,'Ana');
 assert.equal((await Us('tinder').check('demo',route([['tinder.com',{status:200,text:'<title>Tinder | Dating, Make Friends</title>'}]]))).status,'notfound');
 assert.equal((await Us('pornhub').check('demo',route([['pornhub.com',{status:404,text:''}]]))).status,'notfound');
 assert.equal((await Us('psnprofiles').check('demo',route([['psnprofiles',{status:200,text:'',url:'https://psnprofiles.com/search/users?q=demo'}]]))).status,'notfound');
 const vt=withBridge(route([]),async msg=>({text:JSON.stringify({users:[{id:77,login:'demo',city:'Sevilla',country_title:'España',item_count:12,photo:{url:'https://images.vinted.net/a.jpg'}},{id:78,login:'demo2'}]})}));
 const v=await Us('vinted').check('demo',vt);assert.equal(v.status,'found');assert.equal(v.profile.url,'https://www.vinted.es/member/77-demo');assert.equal(v.profile.location,'Sevilla, España');
 const li=Us('linkedin').tabParse({url:'https://www.linkedin.com/in/ana-perez/',title:'Ana Pérez - Analista | LinkedIn',html:'<meta property="og:url" content="https://www.linkedin.com/in/ana-perez">'},'ana-perez');
 assert.equal(li.status,'found');assert.equal(li.profile.displayName,'Ana Pérez');
 assert.equal(Us('linkedin').tabParse({url:'https://www.linkedin.com/authwall?x',title:'LinkedIn',html:''},'ana').status,'unknown');
});
test('0.10 · Recuento de fuentes y Wayback con Fotolog y Taringa',async()=>{
 assert.equal(SOURCES_USER.length,131);assert.equal(SOURCES_EMAIL.length,34);
 const ids=allSources().map(s=>s.id);assert.equal(new Set(ids).size,ids.length);
 const urls=[];await Us('wayback').check('demo',{req:async url=>{urls.push(url);return {status:200,json:()=>({archived_snapshots:{}})};}});
 assert.ok(urls.some(u=>u.includes('fotolog.com'))&&urls.some(u=>u.includes('taringa.net')));
});
test('0.10 · Autocomprobación: no toca la sesión y registra el estado de cada fuente',async()=>{
 const real=globalThis.fetch;globalThis.fetch=async()=>new Response('{}',{status:404});
 const saved={...state.settings};
 try{state.session=newSession();state.settings={...state.settings,disabled:allSources().filter(s=>!['github','e-gravatar'].includes(s.id)).map(s=>s.id)};
  const out=await runDiagnostic({email:'a@example.org',username:'demo'},null,new AbortController().signal);
  assert.equal(out.rows.length,2);assert.ok(out.rows.every(r=>['notfound','unknown','found','na'].includes(r.status)));assert.equal(state.session.trace.length,0);assert.equal(state.session.queries.length,0);
 }finally{globalThis.fetch=real;state.settings=saved;}
});

test('0.10.1 · Instagram con la sesión del navegador, como RASTRO Social-ID',async()=>{
 const seen=[];
 const sess=(map,tab={notFound:true,loggedIn:true,steps:[]})=>{const c=withBridge(route(map),()=>({body:tab}));const req=c.req;c.req=async(url,opts={})=>{seen.push({url,session:opts.session,csrf:(opts.headers||{})['X-CSRFToken']});return req(url,opts);};c.igCookies=async()=>({csrftoken:'CSRF1',sessionid:'S',ds_user_id:'99'});c.settings={};return c;};
 // API con sesión devuelve el usuario
 const ok=await Us('instagram').check('demo.user',sess([['web_profile_info',J({data:{user:IGU}})]]));
 assert.equal(ok.status,'found');assert.match(ok.profile.extra['Método'],/con la sesión de Instagram del navegador/);
 assert.equal(seen[0].session,true);assert.equal(seen[0].csrf,'CSRF1');
 // Con sesión, user null es una negativa fiable
 assert.equal((await Us('instagram').check('nadie.zz',sess([['web_profile_info',J({data:{user:null},status:'ok'})]]))).status,'notfound');
 // API bloqueada: ID en el HTML con sesión → users/{id}/info
 const html='<script>{"id":"4815162342","username":"demo.user"}</script>';
 const full=await Us('instagram').check('demo.user',sess([['web_profile_info',J({},401)],['users/4815162342/info',J({user:{pk:'4815162342',username:'demo.user',full_name:'Ana',follower_count:7}})],['instagram.com/demo.user/',{status:200,text:html}]]));
 assert.equal(full.status,'found');assert.equal(full.profile.followers,7);assert.match(full.profile.extra['Método'],/users\/\{id\}\/info/);
 // users/{id}/info de otra cuenta (ID equivocado) no se acepta como ficha
 const wrong=await Us('instagram').check('demo.user',sess([['web_profile_info',J({},401)],['users/4815162342/info',J({user:{pk:'1',username:'otra'}})],['instagram.com/demo.user/',{status:200,text:html}]]));
 assert.notEqual(wrong.status,'found');
 // Sin sesión, una respuesta anónima vacía NO es «no encontrado»
 const anon=route([['web_profile_info',J({data:{user:null},status:'ok'})],['instagram.com/demo.user/',{status:200,text:'<title>Instagram</title>'}]]);anon.settings={};
 assert.equal((await Us('instagram').check('demo.user',anon)).status,'unknown');
 // Opción desactivada: sin cookies
 seen.length=0;const off=sess([['web_profile_info',J({data:{user:IGU}})]]);off.settings={igSession:false};
 await Us('instagram').check('demo.user',off);assert.equal(seen[0].session,false);
});

test('0.10.2 · Instagram: «usuario vacío» con cookies no es «no encontrado»; decide la pestaña de instagram.com',async()=>{
 const ck=async()=>({csrftoken:'C',sessionid:'S',ds_user_id:'9'});
 const mk=(tab,html='<title>Instagram</title>')=>{const c=withBridge(route([['web_profile_info',J({data:{user:null},status:'ok'})],['instagram.com/demo.user/',{status:200,text:html}]]),()=>({body:tab}));c.igCookies=ck;c.settings={};return c;};
 // Caso del usuario: la extensión ve las cookies pero Instagram responde como a un anónimo → la pestaña encuentra la cuenta
 const f=await Us('instagram').check('demo.user',mk({user:IGU,method:'web_profile_info (www.instagram.com)',loggedIn:true,steps:['www web_profile_info → HTTP 200']}));
 assert.equal(f.status,'found');assert.match(f.profile.extra['Método'],/desde instagram.com \(con sesión\)/);
 // La pestaña, con sesión, no encuentra el usuario → NF
 assert.equal((await Us('instagram').check('demo.user',mk({notFound:true,loggedIn:true,steps:[]}))).status,'notfound');
 // La pestaña sin sesión no basta para NF
 assert.equal((await Us('instagram').check('demo.user',mk({notFound:true,loggedIn:false,steps:[]}))).status,'unknown');
 // Un ID suelto en el HTML (p. ej. el de la cuenta con la que se navega) ya no confirma nada
 assert.equal((await Us('instagram').check('demo.user',mk({notFound:true,loggedIn:false,steps:[]},'<script>"profile_id":"777","profilePage_777"</script>'))).status,'unknown');
});
test('0.10.2 · Instagram nunca queda descartado y los descartes no se restauran',async()=>{
 const src=readFileSync(new URL('../js/engine.js',import.meta.url),'utf8');
 assert.match(src,/soft404' && s\.noDiscard/);assert.doesNotMatch(src,/o\.unreliable \|\| \[\]\)\.forEach/);
 assert.equal(Us('instagram').noDiscard,true);
});

import {buildCsvSummary, csvCell} from '../js/report.js';
test('0.11 · URL de Instagram sin protocolo y descarte de rutas de contenido',()=>{
 assert.equal(parseQuery('instagram.com/ana.demo/?igsh=abc').value,'ana.demo');
 for(const path of ['accounts/login','direct/inbox','reel/123','p/123','demo/post'])
   assert.equal(parseQuery('https://www.instagram.com/'+path+'/').type,'invalid');
});
test('0.11 · 404 con cookies seguido de título de perfil válido',async()=>{
 const ctx=route([['web_profile_info',J({},404)],['instagram.com/ana.perez/',J(IGP)]]);
 ctx.igCookies=async()=>({ds_user_id:'1'});
 const result=await Us('instagram').check('ana.perez',ctx);
 assert.equal(result.status,'found');assert.equal(result.profile.username,'ana.perez');
});
test('0.11 · Los ID del visitante y las insignias ajenas no se asocian al perfil',()=>{
 const r=instagramPageParse('<title>Ana (@ana)</title>{"user_id":"999","is_verified":true}','https://www.instagram.com/ana/','ana');
 assert.equal(r.status,'found');assert.equal(r.profile.extra['ID numérico'],null);assert.ok(!r.profile.verified);
});
test('0.11 · No acepta redirecciones ni otro alias',async()=>{
 const s=Us('instagram');
 assert.equal(tabParse(s,{url:'https://www.instagram.com/otro/',html:IGP,title:'Page not found'},'ana.perez').status,'unknown');
 const c=route([['web_profile_info',J({data:{user:IGU}})],['instagram.com/otra/',J('<title>Instagram</title>')]]);
 assert.equal((await s.check('otra',c)).status,'unknown');
});
test('0.11 · Sin sesión tampoco se usa el puente aunque siteTab esté activo',async()=>{
 const c=route([['web_profile_info',J({data:{user:null}})],['instagram.com/demo/',J('<title>Instagram</title>')]]);
 c.settings={siteTab:true,igSession:false};c.bridge=()=>assert.fail('puente no autorizado');
 assert.equal((await Us('instagram').check('demo',c)).status,'unknown');
});
test('0.11 · 429 suspende las consultas de alias siguientes',async()=>{
 let n=0;const c={igPause:{},settings:{igSession:false},req:async()=>{n++;return {status:429}}};
 for(const u of ['ana','pepe']) assert.equal((await Us('instagram').check(u,c)).limited,true);
 assert.equal(n,1);
});
test('0.11 · Las tres instancias contrastan alias y servidor',async()=>{
 for(const id of ['mastodonworld','masto','fosstodonorg']){
  const s=Us(id),url=s.profileUrl('demo');
  const ctx=acct=>route([['/lookup?',J({id:'23',acct,url})]]);
  assert.equal((await s.check('demo',ctx('demo'))).status,'found');
  assert.equal((await s.check('demo',ctx('demo@otro.example'))).status,'unknown');
  assert.equal(parseQuery(url).value,'demo');
 }
});
test('0.11 · CSV de selección, identificadores largos y fórmulas',()=>{
 const csv=buildCsvSummary([{query:'Q1',name:'Prueba',status:'found',profile:{displayName:'=2+2',extra:{ID:'12345678901234567'}}}]);
 assert.ok(csv.includes("'=2+2"));assert.ok(csv.includes("'12345678901234567"));assert.equal(csv.trim().split('\n').length,2);
 assert.equal(csvCell('a;"b"'),'"a;""b"""');
});
test('0.11 · El modo Instagram no consulta otras fuentes ni alias aleatorios',async()=>{
 const old=state.settings, original=globalThis.fetch, session=state.session, controller=state.controller;
 try{
  state.session=newSession(); state.settings={...old,avatars:false,disabled:[],igSession:false};
  state.controller=new AbortController();let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({data:{user:IGU}}))};
  const q=await runQuery({type:'username',value:'demo.user'},'Prueba',{scope:s=>s.id==='instagram'});
  assert.equal(calls,1);assert.equal(q.results.length,1);assert.equal(q.results[0].status,'found');
 }finally{state.settings=old;state.session=session;state.controller=controller;globalThis.fetch=original}
});
test('0.11 · Instagram renderizado con título genérico y encabezado real',()=>{
 const page={url:'https://www.instagram.com/ana.demo/',title:'Instagram',html:'<main><header><h2><span>ana.demo</span></h2></header></main>'};
 assert.equal(tabParse(Us('instagram'),page,'ana.demo').status,'found');
 assert.equal(tabParse(Us('instagram'),{...page,html:page.html.replace('ana.demo','otra')},'ana.demo').status,'unknown');
 assert.equal(tabParse(Us('instagram'),{...page,challenge:true},'ana.demo').status,'unknown');
});
import {runInNewContext} from 'node:vm';
test('0.11 · Sonda de pestaña real con respuestas simuladas ante 404 y 429',async()=>{
 const code=readFileSync(new URL('../background.js',import.meta.url),'utf8');
 const fn=code.slice(code.indexOf('async function igProfileProbe'),code.indexOf('/* Amazon.es:'));
 for(const status of [404,429]){
  let count=0;
  const result=await runInNewContext(fn+'\nigProfileProbe("demo",true)',{document:{cookie:'ds_user_id=1'},fetch:async()=>{count++;return {status,ok:false}}});
  assert.equal(count,status===404?2:1);assert.equal(result.loggedIn,true);
  assert.equal(status===404?result.notFound:result.limited,true);
 }
});

/* ---------- 0.11.1 ---------- */
import {restoreSession,flushSession,errorReason,hostCooldowns} from '../js/engine.js';
import {retryAfterSeconds} from '../js/http.js';
import {saveSession,listSessions,getSession,deleteSession,sweepOrphans} from '../js/sessions.js';
import {buildEvidence} from '../js/report.js';
const memStore=(data={})=>({data,
 get:async k=>{const o={};for(const x of k===null?Object.keys(data):[k].flat())if(x in data)o[x]=structuredClone(data[x]);return o;},
 set:async o=>{Object.assign(data,structuredClone(o));},remove:async k=>{[k].flat().forEach(x=>delete data[x]);},getKeys:async()=>Object.keys(data)});
/* Ejecuta fn con una sola fuente activa, sesión limpia, fetch y almacenamiento simulados */
async function lab(ids,fn,{check,fetch:f}={}){
 const old={settings:state.settings,session:state.session,controller:state.controller,chrome:globalThis.chrome,fetch:globalThis.fetch},s=allSources().find(x=>x.id===ids[0]),orig=s.check;
 const local=memStore();globalThis.chrome={storage:{local}};if(f)globalThis.fetch=f;if(check)s.check=check;
 state.settings={...state.settings,avatars:false,tab:false,siteTab:false,disabled:allSources().filter(x=>!ids.includes(x.id)).map(x=>x.id)};
 state.session=newSession();state.controller=new AbortController();hostCooldowns.clear();
 try{return await fn({local,run:(value,type='username')=>runQuery({type,value},'Prueba')});}
 finally{await flushSession();s.check=orig;hostCooldowns.clear();Object.assign(state,{settings:old.settings,session:old.session,controller:old.controller});globalThis.chrome=old.chrome;globalThis.fetch=old.fetch;}
}
const jr=(d,status=200,headers={})=>new Response(JSON.stringify(d),{status,headers:{'content-type':'application/json',...headers}});
test('0.11.1 · Google: el correo consultado no cuenta como publicado en el perfil',()=>{
 const old=state.session;state.session=newSession();
 const profile=parseGooglePeople({people:{1:{personId:'123456789012',metadata:{}}}},'a@example.org');
 const r={source:'e-google',name:'Google',status:'found',query:'Q1',profile};
 state.session.queries=[{id:'Q1',type:'email',value:'a@example.org',results:[r]}];computeConfidence();
 assert.equal(r.confidence,'media');assert.ok(!r.why.join().includes('publicado'));state.session=old;
});
test('0.11.1 · La evidencia es la respuesta que confirma la cuenta, no la última',async()=>{
 await lab(['roblox'],async({run})=>{
  const r=(await run('demo')).results[0];assert.equal(r.status,'found');
  assert.match(r.evidence.url,/usernames\/users/);assert.equal(r.evidence.status,200);assert.equal(r.responseSha256,r.evidence.sha256);
  assert.equal(r.evidence.others.length,2);assert.match(r.evidence.others[0].body,/biografía/);
  const out=JSON.parse(buildEvidence({generated:'x',fields:{}}));assert.equal(out.respuestas[0].otras_respuestas.length,2);
 },{fetch:async(u,o)=>/usernames/.test(u)?jr({data:/zq/.test(o.body)?[]:[{id:7,name:'demo'}]}):/thumbnails/.test(u)?jr({errors:[]},404):jr({id:7,description:'biografía'})});
});
test('0.11.1 · Si la principal falla, la evidencia es la complementaria válida (Gravatar heredado)',async()=>{
 await lab(['e-gravatar'],async({run})=>{
  const r=(await run('a@example.org','email')).results[0];assert.equal(r.status,'found');assert.match(r.evidence.url,/gravatar\.com\/[0-9a-f]{32}\.json/);assert.equal(r.evidence.status,200);
 },{fetch:async u=>/\.json/.test(u)?jr({entry:[{preferredUsername:'demo'}]}):jr({},404)});
});
test('0.11.1 · GitHub por correo: evidencia del perfil coincidente, sin cuerpos de terceros',async()=>{
 await lab(['e-github-users'],async({run})=>{
  const r=(await run('a@example.org','email')).results[0];assert.equal(r.status,'found');assert.match(r.evidence.url,/users\/uno$/);
  const otro=r.evidence.others.find(x=>/users\/dos$/.test(x.url));assert.ok(otro&&otro.sha256&&otro.body===undefined);
 },{fetch:async u=>/search/.test(u)?jr({total_count:2,items:[{login:'uno'},{login:'dos'}]}):jr({login:u.split('/').pop(),email:/uno$/.test(u)?'a@example.org':'otro@example.org'})});
});
test('0.11.1 · Deshacer recupera ficha, identificadores, control y evidencia, también tras reabrir',async()=>{
 await lab(['github'],async({run})=>{
  const q=await run('demo'),r=q.results[0];
  const no=applyVerdict(r,{verdict:'notfound'}),si=applyVerdict(no,{verdict:'found',note:'x'});
  const ser=serializeSession();assert.equal(ser.queries[0].results[0].autoResult.snapshot.evidence,undefined);
  const back=undoVerdict(si);assert.equal(back.status,'found');assert.equal(back.profile.displayName,'Ana');assert.equal(back.pivots.length,r.pivots.length);
  assert.equal(back.control,'ok');assert.equal(back.responseSha256,r.responseSha256);assert.ok(back.evidence.body);assert.equal(back.manualVerdict,undefined);assert.equal(back.autoResult,undefined);
  restoreSession(JSON.parse(JSON.stringify(ser)));
  assert.equal(undoVerdict(state.session.queries[0].results[0]).profile.displayName,'Ana');
 },{fetch:async u=>/users\/zq/.test(u)?jr({},404):jr({id:1,login:'demo',name:'Ana',bio:'ana@example.org'})});
});
test('0.11.1 · El motivo del fallo refleja la causa',()=>{
 const s=new AbortController().signal;
 assert.match(errorReason(new Error('HTTP 429: pausa'),s),/^HTTP 429/);assert.match(errorReason(new TypeError('Failed to fetch'),s),/Error de red/);
 assert.match(errorReason(new TypeError("Cannot read properties of null (reading 'x')"),s),/formato inesperado/);
 assert.equal(errorReason(Object.assign(new Error('x'),{name:'TimeoutError'}),s),'Tiempo de espera agotado');
});
test('0.11.1 · Mismo avatar figura como vínculo medio en el CSV de relaciones',()=>{
 const old=state.session;state.session=newSession();
 state.session.queries=[{id:'Q1',type:'username',value:'demo',results:['a','b'].map(s=>({source:s,name:s,status:'found',query:'Q1',profile:{},avatarHash:'1234567890abcdef',avatarSha256:'z'}))}];
 assert.match(buildCsvRelations(),/mismo_avatar;b;cuenta;media/);state.session=old;
});
test('0.11.1 · Un control fallido se reintenta y no inutiliza la fuente',async()=>{
 let n=0;await lab(['github'],async({run})=>{assert.equal((await run('ana')).results[0].status,'found');assert.equal(n,2);},
  {check:async u=>{if(/^zq/.test(u)){if(++n===1)throw new Error('corte');return {status:'notfound'};}return {status:'found',profile:{username:u}};}});
 let caido=true;await lab(['github'],async({run})=>{
  assert.equal((await run('ana')).results[0].status,'unknown');caido=false;assert.equal((await run('eva')).results[0].status,'found');
 },{check:async u=>/^zq/.test(u)?{status:caido?'unknown':'notfound'}:{status:'found',profile:{username:u}}});
});
test('0.11.1 · Retry-After largo en un 5xx no bloquea la búsqueda',async()=>{
 const f=globalThis.fetch;let n=0;globalThis.fetch=async()=>{n++;return new Response('x',{status:503,headers:{'retry-after':'3600'}});};
 try{const t=Date.now(),r=await createRequester({trace:[],timeout:1000,signal:new AbortController().signal})('t','Q').req('https://e.org/');
 assert.equal(r.status,503);assert.equal(n,1);assert.ok(Date.now()-t<1000);}finally{globalThis.fetch=f;}
 assert.equal(retryAfterSeconds('7'),7);assert.equal(retryAfterSeconds('nada'),0);
 const d=retryAfterSeconds(new Date(Date.now()+60000).toUTCString());assert.ok(d>50&&d<=61);
});
test('0.11.1 · La pausa por 429 se mantiene entre consultas',async()=>{
 let n=0;await lab(['github'],async({run})=>{
  await run('ana');const q=await run('eva');assert.equal(n,1);assert.match(q.results[0].reason,/HTTP 429/);
 },{fetch:async()=>{n++;return new Response('x',{status:429});}});
});
test('0.11.1 · La sesión se guarda durante la búsqueda y declara lo que quedó sin consultar',async()=>{
 const gl=allSources().find(x=>x.id==='gitlab'),orig=gl.check;let fin;gl.check=()=>new Promise(r=>{fin=()=>r({status:'notfound'});});
 try{await lab(['github','gitlab'],async({run,local})=>{
  const id=state.session.id,p=run('ana');assert.ok(local.data['rhSession:'+id]);
  await new Promise(r=>setTimeout(r,1300));
  const saved=structuredClone(local.data['rhSession:'+id]);assert.equal(saved.queries[0].results.length,1);assert.equal(saved.queries[0].finished,null);
  fin();await p;await flushSession();assert.equal(local.data['rhSession:'+id].queries[0].planned,undefined);
  restoreSession(saved);const q=state.session.queries[0];assert.equal(q.interrupted,true);assert.ok(q.finished);
  assert.match(q.results.find(r=>r.source==='gitlab').reason,/interrumpida/);assert.equal(q.results.length,2);
 },{check:async()=>({status:'notfound'})});}finally{gl.check=orig;}
});
test('0.11.1 · Sesiones separadas, migración y borrado sin datos huérfanos',async()=>{
 const old=globalThis.chrome,ses=(id,cap,img)=>({id,saved:'2026-01-0'+id.slice(-1),queries:[{id:'Q1',results:[{avatarLocal:img}]}],captures:cap?[{id:cap}]:[]});
 const local=memStore({rhSession:ses('S-1','C1','comun'),'rhCap:C1':1,'rhCap:C2':1,'rhCap:C3':1,'rhCap:C9':1,'rhImg:comun':1,'rhImg:dos':1,'rhImg:suelta':1,rhInbox:['C3']});
 globalThis.chrome={storage:{local}};
 try{
  await saveSession(ses('S-2','C2','comun'));
  assert.deepEqual((await listSessions()).map(s=>s.id),['S-2','S-1']);assert.equal('rhSession' in local.data,false);
  await deleteSession('S-1');assert.equal('rhCap:C1' in local.data,false);assert.ok(local.data['rhImg:comun']);assert.equal(await getSession('S-1'),null);
  assert.deepEqual((await sweepOrphans(null)).sort(),['rhCap:C9','rhImg:dos','rhImg:suelta']);assert.ok(local.data['rhCap:C2']&&local.data['rhCap:C3']);
 }finally{globalThis.chrome=old;}
});
