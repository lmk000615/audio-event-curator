'use strict'
const rowData=new Map(),specData=new Map(),pending=new Map()
function loadRows(tag,rows){rowData.set(tag,rows)}
function loadSpec(k,imgs){specData.set(k,imgs)}
function chunk(map,key,url){
 if(map.has(key)){const data=map.get(key);map.delete(key);map.set(key,data);return Promise.resolve(data)}
 if(pending.has(url))return pending.get(url)
 const p=new Promise((resolve,reject)=>{
  const el=document.createElement('script')
  el.src=url
  el.onload=()=>{
   el.remove();pending.delete(url)
   if(!map.has(key)){reject(new Error('数据版本不匹配，请刷新'));return}
   resolve(map.get(key))
   const limit=map===specData?8:5
   while(map.size>limit)map.delete(map.keys().next().value)
  }
  el.onerror=()=>{el.remove();pending.delete(url);reject(new Error('找不到 '+url+'，请保留原文件夹结构。'))}
  document.head.append(el)
 })
 pending.set(url,p)
 return p
}
function pack(s,c){const t=s+'_'+c;return chunk(rowData,t,'data/'+t+'.js')}
function perFile(atoms){
 const byFile=new Map()
 for(const a of atoms){let k=a.s+'_'+a.c;if(!byFile.has(k))byFile.set(k,new Set());byFile.get(k).add(a.k)}
 return byFile
}
async function pull(atoms){
 const records=[]
 for(let [tag,keys] of perFile(atoms)){
  const data=await pack(...tag.split('_'))
  for(const row of data)if(keys.has(row[2]))records.push(row)
 }
 if(records.length!==total(atoms))throw Error('明细和索引数量不匹配，请刷新复核台')
 return records
}
async function paintSpecs(){
 for(let im of $$('.specimg[data-uid]')){
  if(im.dataset.lazy)continue
  im.dataset.lazy='1'
  const uid=Number(im.dataset.uid),k=Math.floor(uid/128)
  chunk(specData,k,'spectra/'+k+'.js').then(rows=>{
   if(!im.isConnected)return
   const jpeg=rows[uid%128]
   if(jpeg)im.src='data:image/jpeg;base64,'+jpeg
   else im.alt='无可用频谱'
  }).catch(err=>{im.alt='无法读取频谱';notice(err.message)})
 }
}
const player=new Audio()
player.volume=.34
let playing=null,playStop=0,frames=0,seq=[],runningSeq=false
const secs=t=>Number(t).toFixed(2)
function audioPath(row){
 const a=atlas.get(row[2])
 return [DB.parts[a.s],DB.cats[a.c],row[1]].filter(x=>x&&x!=='.').join('/')
}
function urlFor(r){
 return DB.audioRoot+audioPath(r).split('/').map(encodeURIComponent).join('/')
}
function span(r){
 const a=r[3].filter(([l,h])=>l>=0&&l<r[4]&&h>l)
 return a.length?[Math.min(...a.map(x=>x[0])),Math.min(r[4],Math.max(...a.map(x=>x[1])))]:[0,r[4]]
}
function plot(r,duration=0){
 const start=duration?span(r)[0]-.12:0, w=duration||Math.max(.01,r[4])
 const bars=r[3].map(([l,h])=>{
  const a=Math.max(0,(l-start)/w),b=Math.min(1,(Math.min(h,r[4])-start)/w)
  return b>a?`<i class="range" style="left:${100*a}%;width:${100*(b-a)}%"></i>`:''
 }).join('')
 const tick=[0,1,2,3,4]
 return `<div class="spec"><div class="graph" data-start="${start}" data-len="${w}" data-duration="${duration}" title="点击从此处试听。薄荷色横线为供应商标注" onclick="seekHere(event,this)">
 <div class="window"><img class="specimg" style="left:${-100*start/w}%;width:${100*r[4]/w}%" alt="${rid(r[0])} 频谱" data-uid="${r[0]}"><div class="grid"></div><i class="cursor" hidden></i></div>
 ${bars}${tick.map(i=>`<b style="top:${i*25}%">${i===4?'0':(8-i*2)+'k'}</b><em style="left:${i*25}%">${(w*i/4).toFixed(w<1?2:1)}s</em>`).join('')}</div></div>`
}
const showing=new Map()
function card(r,common=0,caption=''){
 showing.set(r[0],r)
 const a=atlas.get(r[2]),v=view==='method'?a:effective(a),lab=DB.cats[a.c]
 return `<article class="clip" data-id="${r[0]}">
 <div class="cliptop flex"><b class="mono">${rid(r[0])}</b>${pill(v.a)}<span class="fill"></span><small>${caption||lab+(v.d>=0&&v.d!==a.c?' → '+DB.cats[v.d]:'')}</small></div>
 ${plot(r,common)}
 <div class="clipbar flex"><button class="main play" onclick="playCard(this,'event')">▶ 事件</button>
 <button class="full" onclick="playCard(this,'full')">全段</button><span class="timer mono">${secs(r[4])}s</span><span class="fill"></span><button class="link" onclick="detail(${r[0]})">详情 ↗</button></div>
 <div class="cliptext"><strong>${esc(DB.reasons[a.r])}</strong><br>主峰 ${r[10]} Hz　段内外差 ${r[5]==null?'不足':r[5]+' dB'}　类内 ${r[11].toFixed(2)}</div></article>`
}
function detail(uid){
 stopAudio()
 const r=showing.get(uid),a=atlas.get(r[2]),v=effective(a)
 const item=(k,s)=>`<dt>${k}</dt><dd>${s}</dd>`
 modal.innerHTML=`<div class="flex"><h2>${rid(uid)} · ${DB.types[a.t][2]}</h2><span class="fill"></span>${closeBtn}</div>
 <p>${partNames[a.s]} / ${DB.cats[a.c]}　${pill(v.a)} ${v.d<0?'':DB.cats[v.d]}</p>
 <section class="focus clip" data-id="${uid}">${plot(r)}
 <div class="flex"><button class="main play" onclick="playCard(this,'event')">▶ 事件</button><button class="full" onclick="playCard(this,'full')">全段</button><span class="timer">${secs(r[4])}s</span><a download href="${urlFor(r)}">原始 WAV</a></div></section>
 <dl>${item('初始建议',pill(a.a)+' '+DB.reasons[a.r])}${item('训练中心',`本类 ${r[11].toFixed(4)} · 分支 ${DB.cats[a.c]} ${r[18]}　最近外类 ${DB.cats[r[12]]||'无'} ${r[13].toFixed(4)}`)}
 ${r[14]?item('训练参考',`最近 ${r[14]} · ${r[15]} · ${r[17].toFixed(4)}　线性 SVM ${r[16]}　与次近大类差 ${r[24].toFixed(4)}`):''}
 ${item('声学线索',`主峰 ${r[10]} Hz　段内外差 ${r[5]==null?'背景不足':r[5]+' dB'}　削波 ${(100*r[19]).toFixed(2)}%`)}
 ${item('事件分数',`语音 ${r[7]}　窗口语音峰值 ${r[8]}　音乐 ${r[9]}`)}
 ${item('标注',r[3].map(([l,h,t,n])=>esc(secs(l)+'–'+secs(h)+' s　'+t+(n?' × '+n:''))).join('<br>')||'缺失')}
 ${r[20]?item('时段或音频问题',esc(r[20])):''}${r[23]!=null?item('相同 PCM',rid(r[23])):''}
 ${item('原始文件',esc(audioPath(r)))}</dl><p>此处用于试听和查证。回到气泡图可对整个分组统一裁定。</p>`
 modal.showModal();modal.scrollTop=0;paintSpecs()
}
function stopAudio(){
 player.pause();cancelAnimationFrame(frames);seq=[];runningSeq=false
 const el=playing?.el
 playing=null
 if(el?.isConnected){
  const line=el.querySelector('.cursor');if(line)line.hidden=true
  el.classList.remove('listening')
  el.querySelector('.play').textContent='▶ 事件';el.querySelector('.full').textContent='全段'
  el.querySelector('.timer').textContent=secs(showing.get(+el.dataset.id)?.[4]||player.duration)+'s'
  if(el.dataset.restore){el.querySelector('.spec').outerHTML=plot(showing.get(+el.dataset.id),Number(el.dataset.restore));delete el.dataset.restore;paintSpecs()}
 }
 const button=$('#seq');if(button)button.textContent='▶ 顺序试听'
}
function advanceAudio(){
 const [n,...left]=seq;stopAudio()
 if(n?.isConnected)runClip(n,'event',null,left)
}
function refreshTime(){
 if(!playing)return
 if(player.currentTime>=playStop-.01||player.ended){advanceAudio();return}
 const el=playing.el,p=el.querySelector('.graph'),t=player.currentTime
 const pct=(t-Number(p.dataset.start))/Number(p.dataset.len)
 const line=p.querySelector('.cursor');line.hidden=pct<0||pct>1;line.style.left=pct*100+'%'
 el.querySelector('.timer').textContent=secs(t)+'s'
 frames=requestAnimationFrame(refreshTime)
}
function runClip(el,mode,at=null,next=null){
 const same=playing?.el===el&&playing.mode===mode&&next===null&&at===null
 stopAudio();if(same)return
 const r=showing.get(+el.dataset.id),[l,h]=span(r),p=el.querySelector('.graph')
 if(runningSeq||next!==null){seq=next||[];runningSeq=true;$('#seq').textContent='■ 停止'}
 playing={el,mode};el.classList.add('listening')
 if(mode==='full'&&Number(p.dataset.duration)>0&&at==null){
  el.dataset.restore=p.dataset.duration;el.querySelector('.spec').outerHTML=plot(r);paintSpecs()
 }
 el.querySelector(mode==='full'?'.full':'.play').textContent='■ 停止'
 playStop=mode==='event'?Math.min(h+.12,r[4]):r[4]
 if(at!=null)playStop=Math.min(playStop,Number(p.dataset.start)+Number(p.dataset.len))
 player.src=urlFor(r)
 player.currentTime=at??(mode==='event'?Math.max(0,l-.1):0)
 const which=playing
 player.play().catch(e=>{if(playing===which&&e.name!=='AbortError'){stopAudio();notice('播放失败。请检查原始 WAV 的位置和浏览器的本地文件权限。')}})
 frames=requestAnimationFrame(refreshTime)
}
player.onended=()=>{if(playing)advanceAudio()}
function seekHere(e,graph){
 const b=graph.getBoundingClientRect(),el=graph.closest('.clip')
 const t=Number(graph.dataset.start)+(e.clientX-b.left)/b.width*Number(graph.dataset.len)
 if(t<0||t>=showing.get(+el.dataset.id)[4])return notice('此处在录音时间范围外')
 runClip(el,'full',t)
}
function playCard(btn,mode){runClip(btn.closest('.clip'),mode)}
function playBatch(){
 if(runningSeq){stopAudio();return}
 const [a,...b]=$$('#compare .clip')
 if(a)runClip(a,'event',null,b)
}
