'use strict'
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],app=$('#app'),modal=$('#modal'),hint=$('#hint')
const esc=s=>String(s??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]))
const num=n=>n.toLocaleString('en-US'),rid=id=>'U'+String(id+1).padStart(6,'0')
$('#classCount').textContent=DB.classes.length+' 类'
const partNames=['训练 · 正常','测试集','训练 · 负样例']
const atlas=new Map(DB.groups.map(x=>[x.k,x]))
const colors=['#149e80','#efa42d','#5084e9','#e5676c','#7a76ba']
const dot=j=>`<i class="dot" style="background:${colors[j]}"></i>`
function pill(j){return `<span class="pill p${j}">${DB.act[j]}</span>`}
const total=gs=>gs.reduce((a,b)=>a+b.n,0)
const closeBtn='<button class="x" onclick="modal.close()" aria-label="关闭">×</button>'
const opts=(list,now)=>list.map(([v,t])=>`<option value="${esc(v)}" ${String(v)===String(now)?'selected':''}>${esc(t)}</option>`).join('')
let infoTimer,view='',serial=0,observer
const U={s:0,c:0,axis:'source',sep:false,status:-1,why:'',unchecked:false,active:'',all:[],inClass:[],scope:[],groups:[],rows:[],hist:[],pos:-1,deck:[],pg:-1,align:true,lastAtom:''}
U.zoom=''
function notice(msg){const el=$('#toast');el.hidden=false;el.textContent=msg;clearTimeout(infoTimer);infoTimer=setTimeout(()=>el.hidden=true,3800)}
function breakdown(gs){const a=colors.map(()=>0);for(const g of gs)a[effective(g).a]+=g.n;return a}
function splitText(nums){return nums.map((v,i)=>v?`<span>${dot(i)}${DB.act[i]} <b>${num(v)}</b></span>`:'').join('')}
function gradient(vals,bar=false){
 const sum=vals.reduce((a,b)=>a+b,0)
 if(!sum)return '#deebeb'
 let pc=0
 const slices=vals.map((q,i)=>{const from=pc;pc+=100*q/sum;return q?colors[i]+' '+from+'% '+pc+'%':''}).filter(Boolean)
 return bar?'linear-gradient(to right,'+slices.join(',')+')':'conic-gradient('+slices.join(',')+')'
}
function navigate(){
 stopAudio();serial++;if(modal.open)modal.close();observer?.disconnect();hint.hidden=true;showing.clear()
 view=['method','history'].includes(location.hash.slice(1))?location.hash.slice(1):'bubbles'
 $$('nav a').forEach(e=>e.classList.toggle('on',e.hash==='#'+view));updateNav()
 if(view==='bubbles')desk()
 else if(view==='method')guide()
 else historyPage()
 window.scrollTo(0,0)
}
function updateNav(){
 $('#undo').disabled=!decisions.length
 $('nav a[href="#history"]').textContent='裁定记录'+(decisions.length?' · '+decisions.length:'')
}
function priorityGroups(){
 const byType=new Map()
 for(const g of DB.groups){
  if(g.s!==U.s||decided.has(g.k)||![1,2].includes(g.a))continue
  const key=g.c+'.'+g.t+'.'+g.a
  if(!byType.has(key))byType.set(key,{key,c:g.c,t:g.t,a:g.a,d:g.d,n:0})
  byType.get(key).n+=g.n
 }
 return [...byType.values()].sort((a,b)=>b.a-a.a||b.n-a.n||a.c-b.c||a.t.localeCompare(b.t))
}
function priorityDialog(){
 stopAudio()
 const list=priorityGroups()
 modal.innerHTML=`<div class="priorityHead"><div class="flex"><h2>分组复核 · ${partNames[U.s]}</h2><span class="fill"></span>${closeBtn}</div>
 <p>按原目录、亚型和状态汇总未裁定录音，组内按同一状态操作。点击下方分组可直接查看三条代表和全组频谱。</p>
 <div class="flex"><label>原目录 <select id="priorityCat" onchange="priorityList()">${opts([[-1,'所有类目'],...DB.classes.filter(c=>list.some(g=>g.c===c)).map(c=>[c,DB.cats[c]])],-1)}</select></label><small>每种状态按条数从多到少排列</small></div></div>
 <div id="priorityList"></div>`
 priorityList();modal.showModal();modal.scrollTop=0
}
function priorityList(){
 const c=Number($('#priorityCat').value),list=priorityGroups().filter(g=>c<0||g.c===c)
 $('#priorityList').innerHTML=[2,1].map(a=>{
  const rows=list.filter(g=>g.a===a)
  if(!rows.length)return ''
  return `<h3>${pill(a)}　${num(rows.length)} 组 · ${num(total(rows))} 条</h3>
  <div class="priorityGrid">${rows.map(g=>`<button data-priority="${g.key}" onclick="openPriority('${g.key}')"><span>${DB.cats[g.c]}${g.a===2?' → '+DB.cats[g.d]:''}</span><strong>${num(g.n)}</strong><small>${g.t} · ${DB.types[g.t][2]}</small><i style="width:${100*g.n/rows[0].n}%;background:${colors[a]}"></i></button>`).join('')}</div>`
 }).join('')||'<p>本分包没有尚未裁定的改标建议或待审组。已标记为继续待审的录音可从气泡图的「待审」查看。</p>'
}
function openPriority(key){
 const b=priorityGroups().find(g=>g.key===key)
 modal.close()
 if(!b)return
 Object.assign(U,{axis:'source',c:b.c,unchecked:true,status:b.a,why:'',sep:false,zoom:'',active:b.t})
 render();backChart()
}
function desk(){
 app.innerHTML=`<div class="dataset flex"><div id="splits" class="tabs"></div><span class="fill"></span><span id="progress"></span><button id="priority" onclick="priorityDialog()"></button><select id="axis" aria-label="分组口径" onchange="update('axis',this.value)"><option value="source">按原始目录</option><option value="target">按当前归属</option></select></div>
 <div class="columns"><aside><div class="flex"><strong id="railTitle">原始类目</strong><small id="size"></small></div><div id="rail"></div></aside>
 <div class="area"><div class="panel map">
 <div class="flex heading"><h1 id="title"></h1><span id="summary"></span><select id="category" aria-label="类目" onchange="update('c',Number(this.value))"></select><span class="fill"></span>
 <button id="byClass" onclick="startDecision('class')"></button></div>
 <div class="flex controls"><div id="legend" class="flex"></div><span class="fill"></span><div class="switch" id="mode"></div></div>
 <div id="zoom" class="flex" hidden></div>
 <div id="stage" role="group" aria-label="亚型分布"></div>
 <div class="flex filter"><span class="tip" id="explain"></span><span class="fill"></span>
 <label><input id="unchecked" type="checkbox" onchange="update('unchecked',this.checked)"> 只看未裁定</label>
 <select id="reason" aria-label="按原因筛选" onchange="update('why',this.value)"></select>
 <button id="batch" onclick="startDecision('filter')">裁定筛选结果</button></div>
 </div><div id="tray"></div></div></div>`
 $('#axis').value=U.axis
 render()
 let width=$('#stage').clientWidth
 observer=new ResizeObserver(()=>{if(view==='bubbles'&&$('#stage')&&width!==$('#stage').clientWidth){width=$('#stage').clientWidth;layout()}})
 observer.observe($('#stage'))
}
function update(k,v){
 if(k==='s'||k==='axis'||k==='c'){U.why='';U.status=-1;U.unchecked=false;U.zoom=''}
 if(k==='status'||k==='unchecked')U.why=''
 if(k==='axis'&&U.c===-1)U.c=0
 U[k]=v
 if(['s','axis','c'].includes(k)){U.active='';window.scrollTo(0,0)}
 render()
}
const categoryName=c=>c===-1?'排除或未定':DB.cats[c]
function render(){
 stopAudio();hint.hidden=true;serial++
 const all=U.all=DB.groups.filter(g=>g.s===U.s)
 const label=g=>U.axis==='source'?g.c:effective(g).d
 const classes=DB.classes.concat(U.axis==='target'?[-1]:[]).map(c=>({c,g:all.filter(g=>label(g)===c)})).filter(o=>o.g.length)
 if(!classes.some(o=>o.c===U.c))U.c=classes[0].c
 U.inClass=classes.find(o=>o.c===U.c).g
 const show=U.inClass.filter(g=>(!U.unchecked||!decided.has(g.k))&&(!U.zoom||effective(g).t===U.zoom))
 $('#zoom').hidden=!U.zoom
 $('#zoom').innerHTML=U.zoom?`<button class="link" onclick="zoomOut()">← 返回全部亚型</button><b>${U.zoom} · ${DB.types[U.zoom][2]}</b><small>每个气泡代表一个原目录训练中心，编号仅在本目录内有效</small>`:''
 const amount=total(all),rev=total(all.filter(g=>decided.has(g.k)))
 $('#splits').innerHTML=[0,2,1].filter(s=>DB.groups.some(g=>g.s===s)).map(s=>`<button onclick="update('s',${s})" aria-pressed="${U.s===s}">${partNames[s]} <b>${num(total(DB.groups.filter(g=>g.s===s)))}</b></button>`).join('')
 $('#progress').innerHTML=`已裁定 <b>${num(rev)}</b> / ${num(amount)} 条`
 $('#priority').textContent='分组复核 · '+num(priorityGroups().length)+' 组'
 $('#railTitle').textContent=U.axis==='source'?'原始类目':'当前归属'
 $('#size').textContent=num(amount)+' 条'
 $('#rail').innerHTML=classes.map(({c,g})=>{
  const ns=breakdown(g),done=total(g.filter(a=>decided.has(a.k)))
  return `<button data-c="${c}" aria-pressed="${U.c===c}" onclick="update('c',${c})" title="${ns.map((n,j)=>n?DB.act[j]+n:'').filter(Boolean).join(' · ')}，已裁定 ${done}"><span>${categoryName(c)}${done===total(g)?' ✓':''}</span><b>${num(total(g))}</b><i style="background:${gradient(ns,true)}"></i></button>`
 }).join('')
 $('#category').innerHTML=opts(classes.map(({c,g})=>[c,categoryName(c)+' · '+num(total(g))]),U.c)
 $('#title').textContent=categoryName(U.c)
 $('#unchecked').checked=U.unchecked
 const counts=breakdown(show)
 const statuses=U.s===2?[4,1,3]:[0,1,2,3]
 $('#legend').innerHTML=[-1,...statuses].map(i=>{
  const n=i===-1?total(show):counts[i]
  return `<button aria-pressed="${U.status===i}" onclick="update('status',${i===U.status?-1:i})" ${n||U.status===i?'':'disabled'}>${i<0?'全部':dot(i)+DB.act[i]} <b>${num(n)}</b></button>`
 }).join('')
 $('#mode').innerHTML=['按亚型合并','按状态拆分'].map((x,j)=>`<button aria-pressed="${U.sep===!!j}" onclick="update('sep',${!!j})">${x}</button>`).join('')
 const filtered=show.filter(g=>U.status<0||effective(g).a===U.status)
 const reasons=new Map()
 for(const g of filtered)reasons.set(g.r,(reasons.get(g.r)||0)+g.n)
 $('#reason').innerHTML=opts([['','所有初判原因'],...[...reasons].sort((a,b)=>b[1]-a[1]).map(([r,n])=>[r,DB.reasons[r]+' · '+num(n)])],U.why)
 if(!reasons.has(U.why))U.why=''
 const map=new Map()
 U.scope=filtered.filter(a=>!U.why||a.r===U.why)
 for(const g of U.scope){
  const v=effective(g),t=v.t, key=t+(U.zoom?'.'+g.c+'.'+g.p:'')+(U.sep&&U.status<0?'-'+v.a:'')
  if(!map.has(key))map.set(key,{key,t,atoms:[]})
  map.get(key).atoms.push(g)
 }
 U.groups=[...map.values()].map(b=>({...b,n:total(b.atoms),ns:breakdown(b.atoms)}))
 const rank=b=>DB.types[b.t][0]===U.c?0:b.t.startsWith('X')?2:1
 U.groups.sort((a,b)=>(U.sep?a.ns.findIndex(Boolean)-b.ns.findIndex(Boolean):0)||rank(a)-rank(b)||a.t.localeCompare(b.t,'en',{numeric:true}))
 $('#summary').textContent=num(total(U.scope))+' 条 · '+U.groups.length+' 组'
 $('#byClass').textContent='裁定整类 · '+num(total(U.inClass))
 $('#batch').disabled=!U.scope.length
 $('#batch').textContent='裁定筛选结果 · '+num(total(U.scope))
 $('#explain').textContent=U.s===2?'负样例独立复核，始终与正样本隔离':U.s===1?'测试集单列，不并入训练。面积代表条数':'圆面积与条数成正比 · 扇区为状态占比 · 点气泡抽听'
 if(!U.groups.length){
  U.rows=[];showing.clear()
  $('#stage').innerHTML='<div class="empty">当前筛选下没有录音。<button onclick="update(\'c\',U.c)">清空筛选</button></div>'
  $('#tray').innerHTML='';U.active='';return
 }
 const prefer=U.groups.find(b=>b.key===U.active)||(!U.zoom&&U.groups.find(b=>b.t===U.active.split('-')[0]))||(!U.zoom&&U.groups.find(b=>b.t===DB.focus&&U.status<0&&b.n>=3))||[...U.groups].sort((a,b)=>b.n-a.n)[0]
 U.active=prefer.key
 layout();choose(prefer.key)
}
function group(){return U.groups.find(b=>b.key===U.active)}
function branchLabel(b){const a=b.atoms[0];return DB.cats[a.c]+' #'+String(a.p).padStart(2,'0')}
function depth(b){return new Set(b.atoms.map(g=>g.c+'.'+g.p)).size}
function zoomIn(){
 const b=group()
 if(U.sep&&U.status<0)U.status=b.ns.findIndex(Boolean)
 U.zoom=b.t;U.active='';render();backChart()
}
function zoomOut(){
 U.active=U.zoom;U.zoom='';render();backChart()
}
function backChart(){window.scrollTo({top:0,behavior:'instant'})}
function showTip(btn){
 const b=U.groups.find(x=>x.key===btn.dataset.key)
 if(!b||!matchMedia('(hover:hover)').matches)return
 hint.innerHTML=`<b>${b.t} · ${U.zoom?branchLabel(b):DB.types[b.t][2]}　${num(b.n)} 条</b><div class="flex">${splitText(b.ns)}</div>`
 hint.hidden=false
 const p=btn.getBoundingClientRect()
 hint.style.top=(p.top-hint.offsetHeight>82?p.top-10-hint.offsetHeight:p.bottom+8)+'px'
 hint.style.left=Math.max(6,Math.min(innerWidth-hint.offsetWidth-10,p.left+p.width/2-hint.offsetWidth/2))+'px'
}
function fit(width,scale,compact){
 const gap=compact?10:14,base=compact?59:69,pad=compact?9:14
 const boxes=U.groups.map(g=>{
  const d=Math.sqrt(g.n)*scale,ext=d<88
  return {g,d,ext,w:Math.max(d,base),h:Math.max(15,d)+(ext?d<46?39:23:0)}
 })
 const dp=[{score:0,rows:[]}]
 for(let j=1;j<=boxes.length;j++){
  let w=0,h=0,best
  for(let i=j-1;i>=0;i--){
   w+=boxes[i].w+(w?gap:0);h=Math.max(h,boxes[i].h)
   if(w>width)break
   const score=dp[i].score+h+pad+90*Math.pow(1-w/width,2)
   if(!best||score<best.score)best={score,rows:dp[i].rows.concat({w,h,items:boxes.slice(i,j)})}
  }
  if(!best)return null
  dp.push(best)
 }
 const rows=dp[boxes.length].rows
 return {rows,gap,pad,h:rows.reduce((n,r)=>n+r.h+pad,-pad)}
}
function layout(){
 if(!U.groups.length)return
 const stage=$('#stage'),w=stage.clientWidth-10,mini=w<660
 if(w<90)return
 const target=mini?Math.max(183,U.groups.length*22):Math.max(211,Math.min(720,Math.max(w*.22,U.groups.length*15)))
 let hi=Math.min(mini?122:183,w)/Math.sqrt(Math.max(...U.groups.map(g=>g.n))),lo=hi*.16
 for(let i=0;i<15;i++){
  const d=(lo+hi)/2,f=fit(w,d,mini)
  if(f&&f.h<=target)lo=d;else hi=d
 }
 let f=fit(w,lo,mini)
 stage.innerHTML=f.rows.map(r=>{
  let gap=f.gap+Math.min(mini?12:38,(w-r.w)/Math.max(1,r.items.length-1))
  return `<div class="band" style="gap:${gap}px">`+r.items.map(({d,g,ext,w})=>{
   const short=U.zoom?DB.cats[g.atoms[0].c].slice(0,2)+' #'+String(g.atoms[0].p).padStart(2,'0'):DB.types[g.t][1],sm=d<46,cap=sm?`${g.t} · ${num(g.n)}<br>${short}`:short
   return `<button class="bubble" data-key="${g.key}" data-n="${g.n}" style="width:${w}px;--d:${d}px" aria-label="${g.t} ${DB.types[g.t][2]} ${g.n} 条" aria-pressed="${g.key===U.active}" onclick="choose('${g.key}',true)" onmouseenter="showTip(this)" onmouseleave="hint.hidden=true">
   <span class="disc" style="background:${gradient(g.ns)}">${sm?'':`<span class="mono">${g.t}</span><b>${num(g.n)}</b>${ext?'':`<span>${short}</span>`}`}</span>${ext?`<span class="cap">${cap}</span>`:''}</button>`
  }).join('')+'</div>'
 }).join('')
}
function shuffle(x){
 for(let i=x.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[x[i],x[j]]=[x[j],x[i]]}return x
}
function firstBatch(rows){
 const order=rows.slice().sort((a,b)=>b[11]-a[11]||a[0]-b[0])
 if(rows.length<=3)return order
 return [order[0],order[Math.floor(order.length*.5)],order[Math.floor(order.length*.9)]]
}
async function choose(key,click=false){
 stopAudio();hint.hidden=true
 if(click&&U.active===key&&U.rows.length){if(U.rows.length>3)step(1);return focusTray()}
 U.active=key;U.rows=[];U.hist=[];U.pos=0;U.pg=-1;showing.clear()
 const now=++serial,b=group();if(!b)return
 $$('.bubble').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.key===key)))
 $('#tray').innerHTML='<p class="empty">读取组内录音…</p>'
 try{
  const rows=await pull(b.atoms)
  if(now!==serial)return
  U.rows=rows;const first=firstBatch(rows);U.hist=[first];U.deck=shuffle(rows.filter(r=>!first.includes(r)))
  tray();if(click)focusTray()
 }catch(e){if(now===serial)$('#tray').textContent=e.message}
}
function focusTray(){
 requestAnimationFrame(()=>{
  const box=$('#tray')?.getBoundingClientRect();if(!box)return
  const d=box.top-$('header').getBoundingClientRect().bottom-9
  if(d<0||box.bottom>innerHeight)window.scrollBy({top:Math.min(d,box.bottom-innerHeight+10),behavior:'instant'})
 })
}
function step(dir){
 if(!U.rows.length)return
 U.pg=-1
 if(dir<0)U.pos=Math.max(0,U.pos-1)
 else if(U.rows.length>3){
  if(U.pos+1===U.hist.length){
   const list=[],prev=U.hist[U.pos]
   while(list.length<3){
    if(!U.deck.length)U.deck=shuffle(U.rows.filter(r=>!list.includes(r))).sort((a,b)=>Number(prev.includes(b))-Number(prev.includes(a)))
    list.push(U.deck.pop())
   }
   U.hist.push(list)
  }
  U.pos++
 }
 tray()
}
function pageOfTray(n){
 U.pg=Math.min(Math.max(n,-1),Math.ceil(U.rows.length/12)-1);tray()
 const box=$('#tray').getBoundingClientRect()
 if(U.pg>=0||box.top<85)window.scrollBy(0,box.top-$('header').offsetHeight-12)
}
function tray(){
 stopAudio();showing.clear()
 const b=group(),data=DB.types[b.t],expanded=U.pg>=0
 const items=expanded?U.rows.slice(U.pg*12,U.pg*12+12):U.hist[U.pos]
 const same=U.align&&!expanded&&items.length>1
 const duration=same?Math.max(...items.map(r=>{const [l,h]=span(r);return h-l}))+.24:0
 const coverage=new Set(U.hist.slice(0,U.pos+1).flat()).size
 const pages=Math.ceil(b.n/12)
 const done=total(b.atoms.filter(g=>decided.has(g.k)))
 const destinations=[...new Set(b.atoms.map(g=>effective(g).d).filter(d=>d>=0))].map(i=>DB.cats[i])
 const direction=U.zoom?branchLabel(b):U.s===2?'负例对照':destinations.length?destinations.join(' / '):'暂不入选'
 const pager=`<div class="flex pager"><button onclick="pageOfTray(${U.pg-1})" ${U.pg<=0?'disabled':''}>上一页</button><label>第 <input type="number" min="1" max="${pages}" value="${U.pg+1}" onchange="pageOfTray(Math.max(0,Math.floor(Number(this.value))-1))"> / ${pages} 页</label><button onclick="pageOfTray(${U.pg+1})" ${U.pg+1>=pages?'disabled':''}>下一页</button></div>`
 $('#tray').innerHTML=`<div class="flex trayhead"><h2><span class="code">${b.t}</span> ${data[2]}</h2><span class="secondary">${direction} · ${num(b.n)} 条</span><span class="fill"></span>
 <div class="flex tools">${expanded?pager:b.n>3?`<button id="prev" onclick="step(-1)" ${U.pos?'':'disabled'}>上一批</button><button id="next" onclick="step(1)">换一批</button>`:''}
 ${expanded||b.n===1?'':'<button id="seq" onclick="playBatch()">▶ 顺序试听</button>'}
 <button id="expand" onclick="pageOfTray(${expanded?-1:0})">${expanded?'回到抽样':'整组 '+num(b.n)+' 条'}</button>
 <button class="main" id="judge" onclick="startDecision('sub')">裁定本组 · ${num(b.n)}</button></div></div>
 <div class="flex trayinfo"><div class="flex counts">${splitText(b.ns)}</div>${done?`<span class="checked">✓ 已裁定 ${num(done)}</span>`:''}<button class="link" onclick="backChart()">↑ 返回气泡图</button><span class="fill"></span>
 ${!expanded&&b.n>3?`<small>已展示 ${num(coverage)} / ${num(b.n)}</small>`:''}
 ${!expanded&&b.n>1?`<label><input type="checkbox" id="align" onchange="U.align=this.checked;tray()" ${same?'checked':''}> 对齐事件起点</label>`:''}</div>
 <div class="cards n${Math.min(items.length,3)}" id="compare">${items.map((r,i)=>card(r,duration,!expanded&&U.pos===0&&b.n>3?['靠近中心','居中','靠近边缘'][i]+' · '+DB.cats[atlas.get(r[2]).c]:'')).join('')}</div>
 ${expanded&&pages>1?pager:''}
 <div class="notes">${data[3]} ${b.n<=3?'本组已全部展示。':expanded?'按原始文件顺序分页，每页最多 12 条。':'首批按与原类中心的相似度取最高、中位和靠近末端的样本。换批优先展示没看过的录音。'} ${same?'统一秒数刻度。':''}绿线为原标注，点频谱可定位试听。</div>
 <div class="flex reasons">${!U.zoom&&depth(b)>1?`<button class="zoomIn" onclick="zoomIn()">展开声学分支 · ${depth(b)}</button>`:U.zoom?'<button class="zoomIn" onclick="zoomOut()">返回亚型</button>':''}<b>按初判原因裁定</b>${reasonList(b.atoms)}</div>`
 paintSpecs()
}
function reasonList(gs){
 const m=new Map()
 for(const g of gs)m.set(g.r,(m.get(g.r)||0)+g.n)
 return [...m].sort((a,b)=>b[1]-a[1]).map(([r,n])=>`<button class="reason" onclick="groupReason('${r}')">${DB.reasons[r]} <b>${num(n)}</b></button>`).join('')
}
function groupReason(reason){
 const list=group().atoms.filter(g=>g.r===reason)
 startDecision('cause',list,DB.reasons[reason])
}
window.addEventListener('hashchange',navigate)
window.addEventListener('scroll',()=>hint.hidden=true,{passive:true})
window.addEventListener('keydown',e=>{
 if(e.metaKey||e.ctrlKey||e.altKey||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return
 if(e.code==='Space'&&playing){e.preventDefault();stopAudio();return}
 if(modal.open||view!=='bubbles'||!U.rows.length)return
 if(U.pg<0){
  if(e.key==='ArrowRight'&&U.rows.length>3)step(1)
  if(e.key==='ArrowLeft'&&U.pos)step(-1)
  if(['1','2','3'].includes(e.key)){const el=$$('#compare .clip')[+e.key-1];if(el)runClip(el,'event')}
 }
})
modal.onclose=()=>{if(!modal.open)stopAudio()}
restore()
navigate()
