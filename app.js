
const DB_NAME='rafeeq-db', DB_VERSION=3;
let db, currentFilter='all', trendFilter='all', calendarDate=new Date(), selectedDate=new Date().toISOString().slice(0,10), pendingAction=null, voiceMode=false, recognition=null;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const stores=['tasks','projects','decisions','purchases','notes','memory','trends','chatHistory'];

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const d=req.result;for(const s of stores)if(!d.objectStoreNames.contains(s))d.createObjectStore(s,{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function all(store){return new Promise((res,rej)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>rej(r.error);});}
function put(store,obj){return new Promise((res,rej)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(obj);tx.oncomplete=()=>res(obj);tx.onerror=()=>rej(tx.error);});}
function del(store,id){return new Promise((res,rej)=>{const tx=db.transaction(store,'readwrite');tx.objectStore(store).delete(id);tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);});}
const uid=()=>crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();
const dateStr=d=>new Date(d).toLocaleDateString('ar-EG',{year:'numeric',month:'long',day:'numeric'});
const today=()=>new Date().toISOString().slice(0,10);

function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2300);}
function escapeHTML(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

function showPage(page){
 $$('.page').forEach(x=>x.classList.toggle('active',x.id==='page-'+page));
 $$('.nav-item').forEach(x=>x.classList.toggle('active',x.dataset.page===page));
 const names={home:'أهلاً بيك 👋',tasks:'المهام',calendar:'التقويم',projects:'المشاريع',decisions:'مركز القرارات',purchases:'المشتريات',notes:'الملاحظات',chat:'اتكلم مع رفيق',memory:'ذاكرتي',settings:'المظهر والثيمات'};
 $('#pageTitle').textContent=names[page]||'رفيق';
 if(page==='calendar')renderCalendar();
 refresh();
}

function askConfirm(title,text,action){
 pendingAction=action;
 $('#confirmTitle').textContent=title;
 $('#confirmText').textContent=text;
 $('#confirmDialog').showModal();
}

$('#confirmYes').addEventListener('click',async e=>{
 e.preventDefault();
 if(pendingAction)await pendingAction();
 pendingAction=null;
 $('#confirmDialog').close();
});

function field(label,name,type='text',value='',extra=''){
 return `<div class="field"><label for="f-${name}">${label}</label>${type==='textarea'?`<textarea id="f-${name}" name="${name}" ${extra}>${escapeHTML(value)}</textarea>`:`<input id="f-${name}" name="${name}" type="${type}" value="${escapeHTML(value)}" ${extra}>`}</div>`;
}
function selectField(label,name,opts,value){
 return `<div class="field"><label>${label}</label><select name="${name}">${opts.map(o=>`<option value="${o[0]}" ${o[0]===value?'selected':''}>${o[1]}</option>`).join('')}</select></div>`;
}

function openEditor(kind,data={}){
 const configs={
  task:{title:data.id?'تعديل المهمة':'مهمة جديدة',store:'tasks',fields:field('اسم المهمة','title','text',data.title||'','required')+field('تفاصيل أو ملاحظات','description','textarea',data.description||'')+field('تاريخ الاستحقاق','due','date',data.due||today(),'required')+selectField('الأولوية','priority',[['normal','عادية'],['high','عالية'],['low','منخفضة']],data.priority||'normal')},
  project:{title:'مشروع جديد',store:'projects',fields:field('اسم المشروع','title','text','','required')+field('وصف المشروع','description','textarea')+field('الموعد المستهدف','due','date',today())},
  decision:{title:'قرار جديد',store:'decisions',fields:field('موضوع القرار','title','text','','required')+field('الخيارات والملاحظات','description','textarea')},
  purchase:{title:'منتج أتابعه',store:'purchases',fields:field('اسم المنتج / الموديل','title','text','','required')+field('الميزانية المستهدفة بالجنيه','budget','number','')+field('رابط المنتج (اختياري)','url','url','')+field('ملاحظات','description','textarea')},
  note:{title:'ملاحظة جديدة',store:'notes',fields:field('العنوان','title','text','','required')+field('المحتوى','description','textarea')},
  memory:{title:'معلومة للذاكرة',store:'memory',fields:field('المعلومة','title','text','','required')+field('تفاصيل إضافية','description','textarea')}
 };
 const c=configs[kind];
 if(!c){toast('نوع العنصر غير معروف');return;}
 $('#modalTitle').textContent=c.title;
 $('#formFields').innerHTML=c.fields;
 $('#editor').dataset.kind=kind;
 $('#editor').dataset.editid=data.id||'';
 $('#editor').showModal();
}

$('#editorForm').addEventListener('submit',async e=>{
 e.preventDefault();
 const kind=$('#editor').dataset.kind;
 const configs={task:'tasks',project:'projects',decision:'decisions',purchase:'purchases',note:'notes',memory:'memory'};
 const store=configs[kind];
 if(!store){toast('تعذر تحديد مكان حفظ البيانات');return;}
 const obj=Object.fromEntries(new FormData(e.target).entries());
 if(!obj.title?.trim())return;
 const id=$('#editor').dataset.editid||uid();
 let old=(await all(store)).find(x=>x.id===id)||{};
 if(kind==='task'){
  obj.completed=old.completed||false;
  obj.history=old.history||[];
  obj.createdAt=old.createdAt||new Date().toISOString();
 }
 obj.id=id;
 obj.updatedAt=new Date().toISOString();
 await put(store,{...old,...obj});
 $('#editor').close();
 e.target.reset();
 toast('اتحفظت بنجاح');
 refresh();
});

function taskHTML(t){
 const due=t.due||'';
 const overdue=!t.completed&&due&&due<today();
 return `<div class="task-row ${t.completed?'done':''}">
 <button class="icon-btn" data-complete="${t.id}" title="تغيير حالة الإنجاز">${t.completed?'✓':'○'}</button>
 <div class="task-info"><strong>${escapeHTML(t.title)}</strong><small>${due?dateStr(due):'بدون موعد'} · ${t.priority==='high'?'أولوية عالية':'أولوية عادية'} ${overdue?'· متأخرة':''}</small></div>
 <div class="task-actions"><button class="icon-btn" data-edit="${t.id}">✎</button><button class="icon-btn" data-defer="${t.id}">↪</button></div>
 </div>`;
}

async function renderTasks(){
 const tasks=await all('tasks');
 let visible=tasks.filter(t=>currentFilter==='all'||(currentFilter==='open'&&!t.completed)||(currentFilter==='done'&&t.completed)||(currentFilter==='overdue'&&!t.completed&&t.due<today()));
 const html=visible.sort((a,b)=>(a.due||'').localeCompare(b.due||'')).map(taskHTML).join('');
 $('#allTasks').innerHTML=html||'<div class="empty">مفيش مهام في التصنيف ده.</div>';
 const todays=tasks.filter(t=>!t.completed&&t.due===today()).sort((a,b)=>(a.priority==='high'?-1:1));
 $('#homeTasks').classList.toggle('empty',!todays.length);
 $('#homeTasks').innerHTML=todays.slice(0,5).map(taskHTML).join('')||'لسه مفيش مهام. نبدأ بإضافة أول مهمة؟';
 $('#todayCount').textContent=tasks.filter(t=>t.due===today()&&!t.completed).length;
 $('#doneCount').textContent=tasks.filter(t=>t.completed).length;
 $('#overdueCount').textContent=tasks.filter(t=>!t.completed&&t.due<today()).length;
 $('#calendarTasks').innerHTML=tasks.filter(t=>t.due===selectedDate).map(taskHTML).join('')||'<div class="empty">مفيش مهام في اليوم ده.</div>';
}

async function renderCalendar(){
 const y=calendarDate.getFullYear(),m=calendarDate.getMonth(),first=new Date(y,m,1),start=(first.getDay()+6)%7,days=new Date(y,m+1,0).getDate(),tasks=await all('tasks');
 $('#monthTitle').textContent=calendarDate.toLocaleDateString('ar-EG',{month:'long',year:'numeric'});
 let html=['الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت','الأحد'].map(d=>`<div class="day-name">${d.slice(0,2)}</div>`).join('');
 for(let i=0;i<start;i++)html+='<div class="day muted"></div>';
 for(let d=1;d<=days;d++){
  const ds=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  html+=`<button class="day ${ds===selectedDate?'selected':''} ${tasks.some(t=>t.due===ds&&!t.completed)?'has-task':''}" data-date="${ds}">${d}</button>`;
 }
 $('#calendarGrid').innerHTML=html;
 $('#selectedDateTitle').textContent='مهام '+dateStr(selectedDate);
 $('#calendarTasks').innerHTML=tasks.filter(t=>t.due===selectedDate).map(taskHTML).join('')||'<div class="empty">مفيش مهام في اليوم ده.</div>';
}

async function renderCards(store,target,empty,extra=''){
 const items=await all(store);
 $(target).innerHTML=items.map(x=>`<article class="mini-card">
 <small>${new Date(x.updatedAt||Date.now()).toLocaleDateString('ar-EG')}</small>
 <h3>${escapeHTML(x.title)}</h3><p>${escapeHTML(x.description||'')}</p>
 ${extra==='purchase'&&x.budget?`<small>الميزانية: ${Number(x.budget).toLocaleString('ar-EG')} ج.م</small>`:''}
 ${extra==='project'&&x.due?`<small>الموعد: ${dateStr(x.due)}</small>`:''}
 </article>`).join('')||`<div class="panel">${empty}</div>`;
}

async function refresh(){
 await renderTasks();
 await renderCards('projects','#projectsList','لسه مفيش مشاريع.');
 await renderCards('decisions','#decisionsList','مفيش قرارات معلقة.');
 await renderCards('purchases','#purchasesList','مفيش منتجات في قائمة المتابعة.','purchase');
 await renderCards('notes','#notesList','مفيش ملاحظات محفوظة.');
 await renderMemory();
}

async function renderMemory(){
 const items=await all('memory');
 $('#memoryList').innerHTML=items.map(x=>`<article class="mini-card memory-card">
 <small>ذاكرة محفوظة بإضافتك</small><h3>${escapeHTML(x.title)}</h3>
 <p>${escapeHTML(x.description||'')}</p>
 <button class="icon-btn" data-memory-delete="${x.id}">حذف المعلومة</button>
 </article>`).join('')||'<div class="panel">لسه مفيش معلومات محفوظة في الذاكرة.</div>';
}

function speakText(text){
 if(!voiceMode||!('speechSynthesis'in window))return;
 window.speechSynthesis.cancel();
 const utterance=new SpeechSynthesisUtterance(text);
 utterance.lang='ar-EG';utterance.rate=1;utterance.pitch=1.03;
 const voices=window.speechSynthesis.getVoices();
 const ar=voices.find(v=>/^ar/i.test(v.lang));
 if(ar)utterance.voice=ar;
 window.speechSynthesis.speak(utterance);
}

function assistantReply(text){addBubble(text,'assistant');speakText(text);}

function toggleVoiceMode(){
 voiceMode=!voiceMode;
 const b=$('#voiceModeBtn');
 if(b){
  b.classList.toggle('on',voiceMode);
  b.innerHTML=voiceMode?'🔊 <span>الصوت شغال</span>':'🔇 <span>الصوت متوقف</span>';
 }
 if(!voiceMode&&'speechSynthesis'in window)window.speechSynthesis.cancel();
 toast(voiceMode?'رفيق هيرد بصوت مسموع':'تم إيقاف الرد الصوتي');
}

function addBubble(text,who='assistant'){
 const el=document.createElement('div');
 el.className='bubble '+who;
 el.textContent=text;
 $('#chatMessages').appendChild(el);
 $('#chatMessages').scrollTop=$('#chatMessages').scrollHeight;
 if(db)put('chatHistory',{id:uid(),role:who==='user'?'user':'assistant',content:String(text),createdAt:new Date().toISOString()}).catch(console.error);
 return el;
}

function parseDatePhrase(s){
 const base=new Date();base.setHours(12,0,0,0);
 if(/بكرة|غدا|غدًا/.test(s)){base.setDate(base.getDate()+1);return base.toISOString().slice(0,10);}
 if(/بعد\s*(\d+)\s*يوم/.test(s)){base.setDate(base.getDate()+Number(s.match(/بعد\s*(\d+)\s*يوم/)[1]));return base.toISOString().slice(0,10);}
 if(/بعد\s*(\d+)\s*أسبوع/.test(s)){base.setDate(base.getDate()+7*Number(s.match(/بعد\s*(\d+)\s*أسبوع/)[1]));return base.toISOString().slice(0,10);}
 if(/بعد\s*(\d+)\s*شهر/.test(s)){base.setMonth(base.getMonth()+Number(s.match(/بعد\s*(\d+)\s*شهر/)[1]));return base.toISOString().slice(0,10);}
 if(/النهارده|اليوم/.test(s))return today();
 return null;
}

function extractTaskTitle(s){
 return s.replace(/^(من فضلك\s*)?(فكرني|فكرني إن|سجل|ضيف|أضف|عايز أسجل|عاوز أسجل|اعمل لي مهمة|اعمل مهمة)\s*/,'')
 .replace(/(بكرة|غدا|غدًا|النهارده|اليوم|بعد\s*\d+\s*(يوم|أسبوع|شهر)).*$/,'')
 .replace(/^(إني|إن)\s*/,'').trim();
}

async function handleChat(message){
 addBubble(message,'user');
 try{
  const recent=[...$('#chatMessages').querySelectorAll('.bubble')].slice(-14).map(el=>({
   role:el.classList.contains('user')?'user':'assistant',
   content:el.innerText||''
  }));
  const response=await fetch('/api/chat',{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   body:JSON.stringify({message,history:recent.slice(0,-1)})
  });
  if(response.ok){
   const data=await response.json();
   assistantReply(data.reply||'حصلت مشكلة في تكوين الرد.');
   if(data.route){
    const meta=document.createElement('small');
    meta.className='ai-route-note';
    meta.textContent=data.route==='strong'?'تحليل متقدم':'محادثة اقتصادية';
    $('#chatMessages').lastElementChild?.appendChild(meta);
   }
   return;
  }
  if(response.status!==404&&response.status!==503){
   const problem=await response.json().catch(()=>({}));
   assistantReply(problem.error||'في مشكلة مؤقتة في خدمة الذكاء الاصطناعي. جرّب تاني بعد شوية.');
   return;
  }
 }catch(err){}

 const looksTask=/(فكرني|سجل|ضيف|أضف|اعمل.*مهمة|عايز.*أعمل|عاوز.*أعمل)/.test(message);
 if(looksTask){
  const due=parseDatePhrase(message);
  const title=extractTaskTitle(message)||message;
  const proposal=document.createElement('div');proposal.className='bubble assistant';
  const box=document.createElement('div');box.className='proposal';
  const heading=document.createElement('strong');heading.textContent='اقتراح تسجيل مهمة';
  const details=document.createElement('div');
  details.textContent=`المهمة: ${title}\nالموعد: ${due?dateStr(due):'لم أحدد موعداً — محتاج توضيح'}`;
  box.append(heading,details);
  if(due){
   const actions=document.createElement('div');actions.className='proposal-actions';
   const yes=document.createElement('button');yes.className='primary';yes.textContent='موافق، احفظها';
   const no=document.createElement('button');no.className='secondary';no.textContent='إلغاء';
   yes.onclick=async()=>{
    await put('tasks',{id:uid(),title,description:'تمت إضافتها من محادثة رفيق',due,priority:'normal',completed:false,history:[],createdAt:new Date().toISOString()});
    box.textContent='تمام، سجلت المهمة بعد موافقتك ❤️';
    refresh();
   };
   no.onclick=()=>{box.textContent='ولا يهمك، مش هسجلها.';};
   actions.append(yes,no);box.append(actions);
  }else{
   const hint=document.createElement('p');
   hint.textContent='قولّي الموعد بشكل أوضح، زي: بكرة أو بعد 3 أيام أو بعد شهر.';
   box.append(hint);
  }
  proposal.append(box);
  $('#chatMessages').appendChild(proposal);
  $('#chatMessages').scrollTop=$('#chatMessages').scrollHeight;
  return;
 }
 if(/(أجل|تأجيل|اتأخرت|متأخر)/.test(message)){assistantReply('نقدر نراجع المهام ونشوف إيه اللي محتاج يتأجل. افتح قسم المهام واستخدم زر التأجيل؛ هطلب موافقتك قبل تغيير الموعد.');return;}
 if(/(ذاكرة|افتكر|احفظ|خزن)/.test(message)){assistantReply('لو عايزني أحتفظ بمعلومة طويلة المدى، افتح قسم «ذاكرتي» واضغط «معلومة». في النسخة دي مش بحفظ أي معلومة تلقائياً من كلامك.');return;}
 if(/(السلام|صباح|مساء|أهلا|ازيك|إزيك)/.test(message)){assistantReply('يا أهلاً بيك يا صاحبي. عامل إيه؟ قولّي نبدأ بإيه، وأنا هفكر معاك خطوة خطوة.');return;}
 assistantReply('أنا سامعك. النسخة دي لسه من غير نموذج ذكاء اصطناعي متصل، ففهمي للمحادثة محدود حالياً. أقدر حالياً أساعدك تسجل مهمة بتاريخ واضح، أو تنظم بياناتك من الأقسام الموجودة.');
}

$('#chatForm').addEventListener('submit',e=>{
 e.preventDefault();
 const input=$('#chatInput');
 const value=input.value.trim();
 if(!value)return;
 input.value='';
 handleChat(value);
});

const voiceModeButton=$('#voiceModeBtn');
if(voiceModeButton)voiceModeButton.addEventListener('click',toggleVoiceMode);

$('#voiceBtn').addEventListener('click',()=>{
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SR){toast('التعرف على الكلام غير مدعوم هنا. جرّب Chrome على Android');return;}
 if(recognition){try{recognition.stop();}catch(_){}recognition=null;$('#voiceBtn').classList.remove('listening');return;}
 const rec=new SR();recognition=rec;rec.lang='ar-EG';rec.interimResults=false;rec.continuous=false;
 $('#voiceBtn').classList.add('listening');
 const voiceHint=$('#voiceHint');
 if(voiceHint)voiceHint.textContent='رفيق بيسمعك دلوقتي... اتكلم بوضوح.';
 rec.onresult=e=>{$('#chatInput').value=e.results[0][0].transcript;$('#chatForm').requestSubmit();};
 rec.onerror=()=>toast('ماقدرتش ألتقط الصوت، جرّب تاني');
 rec.onend=()=>{
  $('#voiceBtn').classList.remove('listening');
  const hint=$('#voiceHint');
  if(hint)hint.textContent='اضغط الميكروفون وتكلم، أو فعّل الصوت عشان تسمع الردود.';
  recognition=null;
 };
 try{rec.start();}catch(err){toast('تعذر تشغيل الميكروفون');}
});

// اهتمامات المستخدم والتريندات
const INTERESTS_KEY='rafeeq-interests-v1';
function readInterests(){try{return JSON.parse(localStorage.getItem(INTERESTS_KEY)||'[]')}catch{return [];}}
function saveInterests(items){localStorage.setItem(INTERESTS_KEY,JSON.stringify(items));renderInterests();}

async function renderTrends(){
 const allItems=(await all('trends')).sort((a,b)=>new Date(b.addedAt)-new Date(a.addedAt));
 const unread=allItems.filter(x=>!x.read).length;
 $('#trendUnreadCount').textContent=`${unread} غير مقروء`;
 $('#trendTotalCount').textContent=`${allItems.length} محفوظ`;
 $('#trendDot').style.display=unread?'block':'none';
 const items=allItems.filter(x=>trendFilter==='all'||(trendFilter==='unread'&&!x.read)||(trendFilter==='read'&&x.read));
 $$('.trend-filter').forEach(b=>b.classList.toggle('active',b.dataset.trendFilter===trendFilter));
 const feed=$('#trendsFeed');
 feed.innerHTML=items.length?items.map(x=>`<article class="trend-card ${x.read?'':'unread'}">
 ${x.read?'':'<span class="trend-new-label">● جديد — لم تقرأه بعد</span>'}
 <h4>${escapeHTML(x.title||'تريند بدون عنوان')}</h4>
 <p>${escapeHTML(x.summary||'')}</p>
 <div class="trend-meta"><span>${escapeHTML(x.topic||'اهتمام عام')}</span><span>${escapeHTML(x.publishedAt||'تاريخ النشر غير متاح')}</span></div>
 <div class="trend-card-actions">${x.url?`<a href="${escapeHTML(x.url)}" target="_blank" rel="noopener">افتح المصدر ↗</a>`:''}
 ${x.read?'':'<button data-trend-read="'+x.id+'">تحديد كمقروء</button>'}
 <button class="remove-trend" data-trend-remove="${x.id}">حذف من قائمتي</button></div>
 </article>`).join(''):`<div class="trend-empty">${trendFilter==='unread'?'مفيش تريندات جديدة غير مقروءة حاليًا.':trendFilter==='read'?'لسه ما علّمتش أي تريند كمقروء.':'لسه مفيش تريندات محفوظة.'} التريندات المحفوظة مش بتتحذف تلقائيًا.</div>`;
}

function renderInterests(){
 const items=readInterests(),wrap=$('#interestChips');
 if(!wrap)return;
 $('#trendTrigger').classList.toggle('has-interests',items.length>0);
 wrap.innerHTML=items.length?items.map((v,i)=>`<span class="interest-chip">${escapeHTML(v)}<button type="button" data-interest-remove="${i}" aria-label="حذف ${escapeHTML(v)}">×</button></span>`).join(''):'<span class="empty-interests">لسه ما أضفتش اهتمامات. ابدأ بالمواضيع اللي تهمك.</span>';
 if(db)renderTrends();
}

async function refreshTrends(){
 const interests=readInterests();
 if(!interests.length){toast('أضف اهتماماتك الأول');return;}
 const b=$('#refreshTrends');b.disabled=true;b.textContent='جاري التحديث…';
 try{
  const response=await fetch('/api/trends',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({interests})});
  if(!response.ok)throw new Error('trends endpoint unavailable');
  const data=await response.json(),existing=await all('trends');
  let added=0;
  for(const item of(data.items||[])){
   const key=item.url||item.title;
   if(existing.some(x=>(x.url||x.title)===key))continue;
   await put('trends',{id:uid(),title:String(item.title||''),summary:String(item.summary||''),topic:String(item.topic||''),url:String(item.url||''),publishedAt:String(item.publishedAt||''),addedAt:new Date().toISOString(),read:false});
   added++;
  }
  await renderTrends();
  toast(added?`اتضاف ${added} تريند جديد، والقديم محفوظ`:'مفيش تريندات جديدة؛ القديم لسه محفوظ');
 }catch(e){toast('التحديث الفعلي محتاج ربط مصدر الأخبار بالخادم. ترينداتك المحفوظة لم تتأثر.');}
 finally{b.disabled=false;b.textContent='↻ تحديث';}
}

$('#refreshTrends').addEventListener('click',refreshTrends);
$$('.trend-filter').forEach(b=>b.addEventListener('click',()=>{
 trendFilter=b.dataset.trendFilter;
 renderTrends();
}));
$('#trendsFeed').addEventListener('click',async e=>{
 const read=e.target.closest('[data-trend-read]'),remove=e.target.closest('[data-trend-remove]');
 if(read){const item=(await all('trends')).find(x=>x.id===read.dataset.trendRead);if(item){item.read=true;await put('trends',item);await renderTrends();}}
 if(remove){const id=remove.dataset.trendRemove;if(confirm('تحذف التريند ده من قائمتك؟')){await del('trends',id);await renderTrends();}}
});
$('#trendTrigger').addEventListener('click',()=>{$('#trendsDialog').showModal();renderInterests();});
$('#closeTrends').addEventListener('click',()=>$('#trendsDialog').close());
$('#interestForm').addEventListener('submit',e=>{
 e.preventDefault();
 const input=$('#interestInput'),value=input.value.trim();
 if(!value)return;
 const items=readInterests();
 if(items.some(x=>x.toLowerCase()===value.toLowerCase())){toast('الاهتمام ده موجود بالفعل');return;}
 if(items.length>=20){toast('تقدر تضيف لحد 20 اهتمام');return;}
 items.push(value);saveInterests(items);input.value='';toast('اتضاف اهتمامك');
});
$('#interestChips').addEventListener('click',e=>{
 const b=e.target.closest('[data-interest-remove]');if(!b)return;
 const items=readInterests();items.splice(Number(b.dataset.interestRemove),1);saveInterests(items);toast('تم حذف الاهتمام');
});
renderInterests();

// المزامنة المشفرة بين الأجهزة
const SYNC_SESSION='rafeeq-sync-session-v1';
let syncToken=null,syncSalt=null,syncKey=null;
const syncStatus=m=>{const el=$('#syncStatus');if(el)el.textContent=m;};

async function deriveVaultKey(password,saltHex){
 const enc=new TextEncoder(),salt=Uint8Array.from(saltHex.match(/.{2}/g),x=>parseInt(x,16));
 const material=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function vaultSnapshot(){
 const data={schema:1,createdAt:new Date().toISOString(),stores:{}};
 for(const name of stores)data.stores[name]=await all(name);
 return data;
}
async function encryptVault(){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const plain=new TextEncoder().encode(JSON.stringify(await vaultSnapshot()));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},syncKey,plain);
 return {iv:btoa(String.fromCharCode(...iv)),ciphertext:btoa(String.fromCharCode(...new Uint8Array(cipher)))};
}
async function decryptVault(record){
 const iv=Uint8Array.from(atob(record.iv),c=>c.charCodeAt(0));
 const cipher=Uint8Array.from(atob(record.ciphertext),c=>c.charCodeAt(0));
 const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},syncKey,cipher);
 return JSON.parse(new TextDecoder().decode(plain));
}
async function apiVault(path,method,body){
 const r=await fetch('/api/vault'+path,{method,headers:{'Content-Type':'application/json',...(syncToken?{Authorization:'Bearer '+syncToken}:{})},body:body?JSON.stringify(body):undefined});
 const d=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(d.error||'تعذر الاتصال بخدمة المزامنة.');
 return d;
}
function setSyncSession(token,salt,key){
 syncToken=token;syncSalt=salt;syncKey=key;
 sessionStorage.setItem(SYNC_SESSION,JSON.stringify({token,salt}));
 $('#syncNow').disabled=false;
}
async function syncRegister(){
 try{
  const email=$('#syncEmail').value.trim(),password=$('#syncPassword').value;
  if(password.length<12)throw Error('كلمة المرور لازم تكون 12 حرفًا على الأقل.');
  const d=await apiVault('/register','POST',{email,password});
  const key=await deriveVaultKey(password,d.salt);
  setSyncSession(d.token,d.salt,key);
  await uploadVault();
  syncStatus('تم إنشاء حساب المزامنة ورفع نسخة مشفّرة بنجاح.');
 }catch(e){syncStatus(e.message);}
}
async function syncLogin(){
 try{
  const email=$('#syncEmail').value.trim(),password=$('#syncPassword').value;
  if(!email||!password)throw Error('اكتب البريد وكلمة المرور.');
  const d=await apiVault('/login','POST',{email,password});
  const key=await deriveVaultKey(password,d.salt);
  setSyncSession(d.token,d.salt,key);
  const remote=await apiVault('','GET');
  if(remote.ciphertext){
   const local=await vaultSnapshot();
   const localCount=Object.values(local.stores).reduce((n,a)=>n+a.length,0);
   if(localCount&&!confirm('فيه بيانات محلية على الجهاز. تنزيل النسخة السحابية هيستبدل البيانات المحلية الحالية. الأفضل تعمل نسخة احتياطية الأول. نكمل؟')){
    syncStatus('تم إلغاء التنزيل؛ بيانات الجهاز لم تتغير.');
    return;
   }
   const snap=await decryptVault(remote);
   await replaceLocalVault(snap);
   await refresh();
   syncStatus('تم تنزيل وفك تشفير بياناتك على هذا الجهاز.');
  }else{
   await uploadVault();
   syncStatus('الحساب جديد؛ تم رفع بيانات هذا الجهاز المشفّرة.');
  }
 }catch(e){syncStatus(e.message);}
}
async function replaceLocalVault(snap){
 if(snap.schema!==1||!snap.stores)throw Error('نسخة المزامنة غير متوافقة.');
 const tx=db.transaction(stores,'readwrite');
 for(const name of stores){
  const os=tx.objectStore(name);os.clear();
  for(const item of(snap.stores[name]||[]))os.put(item);
 }
 await new Promise((resolve,reject)=>{
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
async function uploadVault(){
 if(!syncKey||!syncToken)throw Error('سجّل الدخول أولًا.');
 const encrypted=await encryptVault();
 await apiVault('','PUT',encrypted);
}

$('#syncRegister').addEventListener('click',syncRegister);
$('#syncLogin').addEventListener('click',syncLogin);
$('#syncNow').addEventListener('click',async()=>{
 try{await uploadVault();syncStatus('تم رفع نسخة مشفّرة محدثة.');}
 catch(e){syncStatus(e.message);}
});
$('#syncLogout').addEventListener('click',()=>{
 syncToken=null;syncKey=null;syncSalt=null;
 sessionStorage.removeItem(SYNC_SESSION);
 $('#syncNow').disabled=true;
 syncStatus('تم تسجيل الخروج. بيانات هذا الجهاز لم تُحذف.');
});

// إعدادات المظهر
const themeDefaults={theme:'midnight',accent:'#9274d8',glow:true,density:'comfortable'};

function applyTheme(settings){
 const s={...themeDefaults,...settings};
 document.body.dataset.theme=s.theme;
 document.documentElement.style.setProperty('--purple',s.accent);
 document.documentElement.style.setProperty('--violet',s.accent);
 document.body.classList.toggle('no-glow',!s.glow);
 document.body.classList.toggle('compact',s.density==='compact');
 $$('#themeChoices .theme-choice').forEach(b=>b.classList.toggle('active',b.dataset.themeChoice===s.theme));
 const accent=$('#accentPicker'),glow=$('#glowToggle'),density=$('#densitySelect');
 if(accent)accent.value=s.accent;
 if(glow)glow.checked=s.glow;
 if(density)density.value=s.density;
 localStorage.setItem('rafeeq-theme',JSON.stringify(s));
}
function readTheme(){try{return JSON.parse(localStorage.getItem('rafeeq-theme')||'{}')}catch(e){return {};}}
function initTheme(){applyTheme(readTheme());}

// التنقل والتفاعلات العامة
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');
 if(!b)return;
 if(b.dataset.themeChoice){applyTheme({...readTheme(),theme:b.dataset.themeChoice});toast('تم تغيير شكل رفيق');}
 if(b.id==='resetTheme'){applyTheme(themeDefaults);toast('رجعنا إعدادات المظهر الأصلية');}
 if(b.dataset.page)showPage(b.dataset.page);
 if(b.dataset.pageLink)showPage(b.dataset.pageLink);
 if(b.dataset.action)openEditor(b.dataset.action.replace('new-',''));
 if(b.dataset.filter){
  currentFilter=b.dataset.filter;
  $$('.filter').forEach(x=>x.classList.toggle('active',x===b));
  renderTasks();
 }
 if(b.dataset.date){selectedDate=b.dataset.date;renderCalendar();}
 if(b.dataset.memoryDelete){
  const id=b.dataset.memoryDelete;
  askConfirm('حذف المعلومة؟','هل أنت متأكد إنك عايز تحذف المعلومة دي من ذاكرتك؟',async()=>{await del('memory',id);refresh();});
 }
 if(b.dataset.complete){
  const t=(await all('tasks')).find(x=>x.id===b.dataset.complete);
  if(t)askConfirm(t.completed?'إعادة فتح المهمة؟':'تأكيد الإنجاز',`هل أنت متأكد إنك عايز ${t.completed?'تعيد فتح':'تسجل إنجاز'} "${t.title}"؟`,async()=>{
   t.completed=!t.completed;
   t.completedAt=t.completed?new Date().toISOString():null;
   await put('tasks',t);refresh();
  });
 }
 if(b.dataset.edit){
  const t=(await all('tasks')).find(x=>x.id===b.dataset.edit);
  if(t)openEditor('task',t);
 }
 if(b.dataset.defer){
  const t=(await all('tasks')).find(x=>x.id===b.dataset.defer);
  if(t){
   const next=prompt('اكتب الموعد الجديد بصيغة YYYY-MM-DD');
   if(next&&/^\d{4}-\d{2}-\d{2}$/.test(next)){
    askConfirm('تأكيد تأجيل المهمة',`هننقل "${t.title}" من ${t.due} إلى ${next}. هل توافق؟`,async()=>{
     t.history=[...(t.history||[]),{from:t.due,to:next,at:new Date().toISOString()}];
     t.due=next;await put('tasks',t);refresh();
    });
   }
  }
 }
});

const accentPicker=$('#accentPicker');
if(accentPicker)accentPicker.addEventListener('input',e=>applyTheme({...readTheme(),accent:e.target.value}));
const glowToggle=$('#glowToggle');
if(glowToggle)glowToggle.addEventListener('change',e=>applyTheme({...readTheme(),glow:e.target.checked}));
const densitySelect=$('#densitySelect');
if(densitySelect)densitySelect.addEventListener('change',e=>applyTheme({...readTheme(),density:e.target.value}));

$('#prevMonth').onclick=()=>{calendarDate.setMonth(calendarDate.getMonth()-1);renderCalendar();};
$('#nextMonth').onclick=()=>{calendarDate.setMonth(calendarDate.getMonth()+1);renderCalendar();};
$('#todayLabel').textContent=new Date().toLocaleDateString('ar-EG',{weekday:'long',year:'numeric',month:'long',day:'numeric'});

initTheme();

(async()=>{
 try{
  db=await openDB();
  const savedChat=(await all('chatHistory')).sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)).slice(-100);
  for(const m of savedChat){
   const el=document.createElement('div');
   el.className='bubble '+(m.role==='user'?'user':'assistant');
   el.textContent=m.content;
   $('#chatMessages').appendChild(el);
  }
  await refresh();
  renderInterests();
 }catch(err){
  toast('حصلت مشكلة في قاعدة البيانات على الجهاز');
  console.error(err);
 }
})();

if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
