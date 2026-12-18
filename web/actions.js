'use strict'
let decisions=[],decided=new Map(),currentDecision=null,dirty=false,writing=false
function memoryKey(){return 'audio-curator-v1-'+DB.v}
function effective(g){return decided.get(g.k)||g}
function rebuild(){
 decided.clear()
 for(const op of decisions)for(const key of op.keys){
  const g=atlas.get(key)
  if(op.mode==='reset'){decided.delete(key);continue}
  let a=g.a,d=g.d,t=op.sub||g.t
  if(op.mode==='drop'){a=3;d=-1}
  if(op.mode==='keep'){a=g.s===2?4:0;d=g.c}
  if(op.mode==='wait'){a=1;d=g.d}
  if(op.mode==='move'){d=op.dest;a=g.s===2?4:g.c===d?0:2}
  decided.set(key,{a,d,t,note:op.note,at:op.at})
 }
}
function validOps(ops){
 return Array.isArray(ops)&&ops.every(op=>op&&['reset','keep','wait','move','drop','accept'].includes(op.mode)&&
 typeof op.name==='string'&&typeof op.caption==='string'&&typeof op.at==='string'&&typeof op.note==='string'&&
 Array.isArray(op.keys)&&op.keys.length&&op.keys.every(k=>atlas.has(k))&&
 (op.mode!=='move'||DB.classes.includes(op.dest))&&(!op.sub||op.mode==='move'&&DB.types[op.sub]?.[0]===op.dest&&op.keys.every(k=>atlas.get(k).s!==2)))
}
function restore(){
 try{const ops=JSON.parse(localStorage.getItem(memoryKey())||'[]');if(!validOps(ops))throw Error();decisions=ops;rebuild()}
 catch{notice('本地记录无法读取，请使用导入备份。裁定后请导出 JSON。');dirty=true}
}
function sync(){
 stopAudio();rebuild()
 try{localStorage.setItem(memoryKey(),JSON.stringify(decisions));dirty=false}
 catch{dirty=true;notice('浏览器保存失败，本次更改仅在内存中。请立刻导出 JSON 备份。')}
 updateNav()
 if(view==='bubbles')render();else if(view==='history')historyPage()
}
window.addEventListener('storage',e=>{if(e.key===memoryKey()&&!dirty){restore();if(modal.open)modal.close();navigate();notice('已同步另一窗口的裁定')}})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
function undoLast(){
 if(!decisions.length||writing)return
 const last=decisions.pop();sync();if(!dirty)notice('已撤销「'+last.caption+'」，涉及 '+num(total(last.keys.map(k=>atlas.get(k))))+' 条')
}
function decisionScope(kind){
 if(kind==='class')return U.inClass
 if(kind==='filter')return U.scope
 return group().atoms
}
function startDecision(kind,list,why=''){
 stopAudio()
 const atoms=list||decisionScope(kind)
 if(!atoms.length)return
 const n=total(atoms),review=total(atoms.filter(g=>decided.has(g.k)))
 const parts=[partNames[U.s],categoryName(U.c)]
 if(kind==='class')parts.push('整个类目')
 if(U.zoom&&kind!=='class')parts.push(U.zoom,kind==='filter'?'声学分支筛选':branchLabel(group()))
 if(kind==='filter')parts.push('当前筛选',U.status<0?'全部状态':DB.act[U.status],U.why?DB.reasons[U.why]:'',U.unchecked?'未裁定':'')
 if(kind==='sub'||kind==='cause')parts.push(group().t+' '+DB.types[group().t][2],why||'',U.status>=0?DB.act[U.status]:U.sep?DB.act[group().ns.findIndex(Boolean)]:'')
 const name=parts.filter(Boolean).join(' / '),neg=U.s===2
 currentDecision={name,atoms,n,neg,kind}
 const edits=[['keep',neg?'确认负例':'保留原类'],['move',neg?'调整负例类目':'整组改标'],['drop','整组剔除'],['wait','继续待审'],['accept','采纳初判'],['reset','恢复未裁定']]
 const preferred=[...new Set(atoms.filter(a=>a.d>=0&&a.d!==a.c).map(a=>a.d))]
 const autofill=preferred.length===1?preferred[0]:-1
 const affected=new Map()
 for(const a of atoms){const t=effective(a).t;affected.set(t,(affected.get(t)||0)+a.n)}
 modal.innerHTML=`<div class="flex"><h2>批量裁定 · ${num(n)} 条</h2><span class="fill"></span>${closeBtn}</div>
 <p>${esc(name)}</p><div class="scopeBox"><div class="flex counts">${splitText(breakdown(atoms))}</div>
 <details><summary>涉及 ${affected.size} 个分组，已裁定 ${num(review)} 条</summary>${[...affected].map(([t,n])=>esc(t+' '+DB.types[t][1]+' × '+num(n))).join('　')}</details></div>
 ${kind==='class'?'<p class="warn">整类操作包含此类的全部状态和原因，会覆盖已有裁定。只处理图中筛选结果请使用「裁定筛选结果」。</p>':''}
 <p>${neg?'操作仅影响训练负样例。调整类目只改变负例对应的目录，不转成正例。':U.s===1?'操作只更新测试集的复核清单，测试录音不进入训练候选。':'只更新清单。一次操作覆盖上述范围内的全部录音，包括未抽到和未翻页的部分。'}</p>
 <div class="moves">${edits.map(([k,n])=>`<button data-op="${k}" onclick="pickOp('${k}')" aria-pressed="false">${n}</button>`).join('')}</div>
 <div id="targetBox" hidden><label>目标类目 <select id="to" onchange="targetChanged()">${opts([[-1,'请选择目标类目'],...DB.classes.map(i=>[i,DB.cats[i]])],autofill)}</select></label> <label id="subBox" ${neg?'hidden':''}>亚型 <select id="toSub"></select></label>
 <p>沿用原分组时只修改归属，声型编号继续用于追溯。另选亚型会把所选录音合并到该组。</p></div>
 <input id="note" maxlength="160" class="wide" placeholder="可选 · 写下这次裁定的依据">
 <p id="effect">请选择一种处理方式</p><div class="flex end"><button onclick="modal.close()">取消</button><button id="apply" class="main" onclick="confirmDecision()" disabled>确认应用到 ${num(n)} 条</button></div>`
 modal.showModal();modal.scrollTop=0;targetChanged()
}
function targetChanged(){
 const c=Number($('#to').value)
 $('#toSub').innerHTML=opts([['','沿用原分组'],...Object.keys(DB.types).filter(t=>DB.types[t][0]===c&&c>=0&&t!=='TX').map(t=>[t,t+' · '+DB.types[t][2]])],'')
 if(currentDecision.mode)pickOp(currentDecision.mode)
}
function pickOp(mode){
 const d=currentDecision;d.mode=mode
 $$('.moves button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.op===mode)))
 $('#targetBox').hidden=mode!=='move'
 const target=Number($('#to').value)
 const invalid=mode==='move'&&target<0
 $('#apply').disabled=invalid
 $('#effect').textContent=invalid?'请指定目标类目。':({
  accept:'按初始建议分别处理。初判为待审的录音仍保留待审状态。',
  reset:'清除本次范围的人工裁定，恢复初始建议。可以撤销此次操作。',
  keep:d.neg?'确认作为原类的负样例。':'所有录音均回到各自的原标。硬性异常及跨包重复仍从训练候选中隔离。',
  drop:'整组不再用于候选清单。磁盘上的 WAV 和 TXT 会保留。',
  wait:'将这一批标成待审，保留初始建议方向。',
  move:'统一调整到「'+DB.cats[target]+'」'+(d.neg?'的负样例。':'。原标已相同的录音记为保留。')
 })[mode]
}
function confirmDecision(){
 const d=currentDecision,mode=d.mode
 if(!mode||$('#apply').disabled)return
 const dest=Number($('#to').value),sub=mode==='move'&&!d.neg?$('#toSub').value:''
 const caption=$('.moves [aria-pressed=true]').textContent+(mode==='move'?' → '+DB.cats[dest]+(sub?' · '+sub:''):'')
 decisions.push({name:d.name,caption,mode,dest,sub,note:$('#note').value.trim(),at:new Date().toISOString(),keys:d.atoms.map(x=>x.k)})
 if(d.kind==='class'){U.status=-1;U.why='';U.unchecked=false;U.zoom=''}
 modal.close();sync();if(!dirty)notice(caption+' · 已更新 '+num(d.n)+' 条，可撤销')
}
function historyPage(){
 const n=total(DB.groups.filter(g=>decided.has(g.k)))
 app.innerHTML=`<div class="history"><div class="flex"><h1>裁定记录</h1><span class="fill"></span><button onclick="exportDialog()">备份 / 导入</button></div>
 <p>共 ${num(n)} 条有裁定记录 · ${num(decisions.length)} 次批量操作。后一次裁定覆盖相同范围的前一次裁定。${dirty?'本地保存失败，请立即备份。':'记录保存在当前浏览器。'}</p>
 <div class="histlist">${decisions.slice().reverse().map((o,i)=>`<article class="panel"><div class="flex"><b>${esc(o.caption)}</b><span>${num(total(o.keys.map(k=>atlas.get(k))))} 条</span><span class="fill"></span><small>${esc(new Date(o.at).toLocaleString())}</small>${!i?'<button onclick="undoLast()">撤销本次</button>':''}</div><p>${esc(o.name)}</p>${esc(o.note)}</article>`).join('')||'<div class="panel empty">还没有批量裁定。<a href="#bubbles">从气泡图开始 →</a></div>'}</div></div>`
}
function candidate(g){
 const v=effective(g)
 return g.s===0&&!['leak','dup','conflict','quiet','abnormal'].includes(g.r)&&(v.a===0||v.a===2&&decided.has(g.k))
}
function candidateConflicts(){
 const types=new Map()
 for(const g of DB.groups.filter(candidate)){
  const {t,d}=effective(g)
  if(!types.has(t))types.set(t,new Map())
  const counts=types.get(t)
  counts.set(d,(counts.get(d)||0)+g.n)
 }
 return [...types.entries()].filter(([t,counts])=>counts.size>1)
}
function exportDialog(){
 stopAudio()
 const n=total(DB.groups.filter(candidate))
 const clashes=candidateConflicts()
 modal.innerHTML=`<div class="flex"><h2>导出与备份</h2><span class="fill"></span>${closeBtn}</div>
 <p>CSV 每条录音一行，含源路径、原标、亚型、声学线索、初判与当前裁定。导出不会搬动音频。</p>
 ${clashes.length?`<details open class="warn" id="conflictList"><summary>训练候选中有 ${clashes.length} 个亚型编号同时落在多个大类</summary>
 ${clashes.map(([t,counts])=>`<div><b>${t} · ${DB.types[t][2]}</b>　${[...counts].map(([c,n])=>DB.cats[c]+' '+num(n)+' 条').join(' / ')}</div>`).join('')}
 <p>可按当前归属查看相关气泡，统一改标或选用对应亚型。导出会保留你的裁定。</p></details>`:'<p>训练候选中，每个亚型编号只对应一个大类。此检查不比较不同编号的频谱。</p>'}
 <div class="exportlist"><button onclick="csvOut('all')">全部清单 <b>${num(DB.n)}</b></button>
 <button onclick="csvOut('train')">训练候选 <b>${num(n)}</b></button>
 ${view==='bubbles'?`<button onclick="csvOut('filter')" ${U.scope.length?'':'disabled'}>当前筛选 <b>${num(total(U.scope))}</b></button><button onclick="csvOut('sub')" ${U.scope.length?'':'disabled'}>当前气泡 <b>${num(total(group()?.atoms||[]))}</b></button>`:''}</div>
 <p>训练候选包含训练正常包中的保留项与已裁定的改标项，排除标注异常、静音及明确重复。未确认的自动改标不进入候选。负例和测试集单独保留在全部清单中。</p>
 <hr><h3>保存你的分组裁定</h3><p>换浏览器或移动工程前请备份。导入会使用同一版工程的备份替换当前裁定。</p>
 <div class="flex"><button class="main" onclick="backup()">导出裁定 JSON</button><button onclick="$('#import').click()">导入备份</button><a href="初版清洗清单.csv" download>初版 CSV</a></div>
 <div id="result"></div>`
 modal.showModal()
}
function downloadFile(name,blob){
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
function backup(){downloadFile('分组裁定_'+DB.v+'.json',new Blob([JSON.stringify({v:DB.v,decisions})],{type:'application/json'}))}
document.getElementById('import').onchange=async e=>{
 const f=e.target.files[0];if(!f)return
  try{
  const x=JSON.parse(await f.text())
  if(x.v!==DB.v||!validOps(x.decisions))throw Error('无效备份或数据版本不同')
  if(confirm('将用备份中的 '+x.decisions.length+' 次裁定替换当前的 '+decisions.length+' 次记录。确认导入吗？')){
   decisions=x.decisions;modal.close();sync();if(!dirty)notice('已恢复裁定')
  }
 }catch(err){$('#result').textContent=err.message}finally{e.target.value=''}
}
function csvCell(v){return typeof v==='number'?String(v):'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"'}
const csvLine=v=>v.map(csvCell).join(',')+'\r\n'
async function csvOut(type){
 if(writing)return
 writing=true
 const atoms=type==='all'?DB.groups:type==='train'?DB.groups.filter(candidate):decisionScope(type)
 const count=total(atoms),files=perFile(atoms),msg=$('#result')
 const state=new Map(atoms.map(g=>[g.k,effective(g)]))
 const parts=['\ufeff',csvLine(['编号','分包','原始目录','原分组','初判','建议归属','当前亚型','亚型名','当前状态','当前归属','已裁定','备注','初判原因','WAV相对路径','TXT相对路径','原始标注','总秒数','段内外差dB','主峰Hz','本类中心相似度','最相近外类','外类中心相似度','训练参考','参考亚型','参考余弦','SVM','语音分','局部语音峰','音乐分','原型序号','问题','重复关联ID','分组键'])]
 let n=0
 try{
  for(const [tag,keys] of files){
   msg.textContent='正在生成 '+num(n)+' / '+num(count)
   let lines=[]
   for(const r of await pack(...tag.split('_'))){
    if(!keys.has(r[2]))continue
    const g=atlas.get(r[2]),v=state.get(g.k),p=audioPath(r)
    lines.push(csvLine([rid(r[0]),DB.parts[g.s],DB.cats[g.c],g.t,DB.act[g.a],DB.cats[g.d],v.t,DB.types[v.t][2],DB.act[v.a],DB.cats[v.d],v.at?'是':'否',v.note,DB.reasons[g.r],p,r[25]?p.slice(0,-r[1].length)+r[25]:'',JSON.stringify(r[3]),r[4],r[5],r[10],r[11],DB.cats[r[12]],r[13],r[14],r[15],r[14]?r[17]:'',r[16],r[7],r[8],r[9],r[18],r[20],r[23]===null?'':rid(r[23]),g.k]))
    n++
   }
   parts.push(new Blob(lines));await new Promise(r=>setTimeout(r,0))
  }
  if(n!==count)throw Error('导出条数不一致，请核对文件完整性')
  downloadFile('声音复核_'+({all:'全量',train:'训练候选',sub:'分组',filter:'筛选'})[type]+'_'+count+'.csv',new Blob(parts,{type:'text/csv;charset=utf-8'}))
  msg.textContent='已生成 '+num(n)+' 条清单'
 }catch(e){msg.textContent=e.message}finally{writing=false}
}
