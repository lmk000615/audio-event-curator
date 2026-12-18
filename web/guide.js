'use strict'
function guide(){
 const stages=['隔离分包','事件对齐','特征融合','聚类与校准','质量筛查','整组裁定']
 const train=DB.groups.filter(g=>g.s===0)
 const counts=breakdownInitial(train)
 const cards=Object.entries(DB.cases)
 const leads=DB.classes.map(c=>`<div>${esc(DB.cats[c])} · ${num(DB.trusted[c])} 条 <b>${DB.cuts[c].toFixed(3)}</b></div>`).join('')
 const jump=i=>`<button onclick="document.getElementById('method-${i}').scrollIntoView({block:'start'})"><b>0${i+1}</b><strong>${stages[i]}</strong></button>`
 const step=(i,label,body)=>`<section class="panel chapter" style="scroll-margin-top:96px" id="method-${i}"><h2>0${i+1}　${label}</h2>${body}</section>`
 app.innerHTML=`<div class="guide"><section class="panel guidehead"><span class="kicker">Audio Event Curator · 工作原理</span>
 <h1>从录音到可复听的亚型</h1><p>本次共 ${num(DB.n)} 条，${DB.hours} 小时，${DB.classes.length} 个类目。以下数字和案例反映初始建议。</p>
 <div class="flow">${stages.map((_,i)=>jump(i)).join('')}</div></section>
 ${step(0,'分开训练、测试和负例',`<p>以一条 WAV 为单位，解析同名 TXT 的所有标注段。测试与负例不参与训练。按采样率、声道数和采样字节做 SHA-256 比较，先隔离跨包完全相同的训练记录，再拟合中心。录制设备不同、变速或重编码的副本可能漏过。</p><div class="callout">跨测试包重复 ${num(total(DB.groups.filter(g=>g.r==='leak')))} 条，其他重复和标注冲突 ${num(total(DB.groups.filter(g=>['dup','conflict'].includes(g.r))))} 条。</div>`)}
 ${step(1,'在原时间轴上对齐事件',`<p>将音频转换为 16 kHz 单声道。频谱以 40 ms 窗和 10 ms 步长计算。YAMNet 在最早和最晚标注之间取窗，两端各尽量保留 50 ms。每个约 0.96 秒的窗口以 0.48 秒滑动，按与有效标注重叠的帧数加权平均。裁剪后加回起点偏移，不拉伸音频。</p>
 <p>选取本轮训练集的一个实例，绿色横线代表标注。</p><div class="flex casepicker">${cards.map(([a])=>`<button onclick="methodCase(${a})">${DB.act[a]}示例</button>`).join('')}</div><div class="guidegrid" id="example"></div>`)}
 ${step(2,'五类谱形特征与神经网络嵌入',`<div class="components"><div><strong>65%　频谱形态</strong><small>1,730 维 · NumPy / SciPy</small></div><div><strong>35%　YAMNet</strong><small>1,024 维 · ONNX Runtime</small></div></div>
 <p>频峰分布占形态分支的 28%，时间自相关 20%，多尺度频移 15%，调制频谱 17%，纹理 20%。分别捕捉主音、重复、滑音方向、速度和谐波纹理。各分支归一化后乘权重平方根，拼接归一化，计算余弦。相似度不代表分类概率。</p>`)}
 ${step(3,'每批数据独立学习声学分支',`<div class="miniFlow"><span>训练候选</span><i>→</i><span>MiniBatch K-Means</span><i>→</i><span>平均连接层次聚类</span><i>→</i><span>${DB.nCent} 个中心</span></div>
 <p>每个类目独立拟合。对聚类中心按欧氏距离做平均连接，避免生成全部录音两两比较的矩阵。Z 开头的组由本轮拟合，名称显示主峰中位数，编号不能跨数据集复用。点击「展开声学分支」可检查合并亚型里的不同来源。</p>
 <p>本轮使用 ${DB.refs} 条训练参考。提供两种以上亚型后，用最近参考与类别平衡线性 SVM 交叉核对。两者一致、参考余弦至少 0.82、领先其他大类至少 0.065 时才按强证据处理。自动改标还要求对应外类中心余弦至少 0.82，且领先本类超过 0.03。没有参考时，跨类疑点留待人工裁定。</p>`)}
 ${step(4,'从声型和质量分别判断',`<p>每类取有效训练音频与本类最近中心余弦的第 7 百分位作为复听线。低匹配可能来自新亚型或录制条件改变。V 组为负例，X 组为异常或重复。直接看分支规模无法确认录音是噪声。</p>
 <details><summary>每类参与拟合的训练数量和复听线</summary><div class="cuts">${leads}</div></details>
 <p>用标注段内能量第 75 百分位与段外中位数之差估计背景对比，段外不足 0.2 秒则不计算。通常低于 8 dB、语音分至少 0.18 或削波达 1% 提示复听。人声事件及部分持续事件有例外。严重削波、近静音、重复、低对比且匹配弱等可建议剔除。上述经验线未经独立金标校准。</p>`)}
 ${step(5,'抽听三条，再决定操作范围',`<div class="totals">${counts.slice(0,4).map((n,i)=>`<div>${pill(i)}<strong>${num(n)}</strong><small>训练包 · 初判</small></div>`).join('')}</div>
 <p>点气泡先看最高、中位和靠近低端的样本。换批、查看整组后，选择本组、筛选结果或整类。整类会覆盖该类已做的裁定。训练候选含保留项和确认的改标项，仍隔离标注异常、近静音和完全重复。请保存 JSON 备份，原始录音保持原样。</p>
 <div class="flex"><a class="cta" href="#bubbles">打开气泡图</a><a href="分组概览.csv" download>下载分组概览</a><a href="初版清洗清单.csv" download>下载初判清单</a></div>`)}</div>`
 if(cards.length)methodCase(cards[0][0])
}
function breakdownInitial(rows){
 return DB.act.map((_,i)=>total(rows.filter(g=>g.a===i)))
}
function methodCase(a){
 stopAudio()
 const [s,c,r]=DB.cases[a],g=atlas.get(r[2])
 $('#example').innerHTML=card(r)+`<div><h3>${esc(DB.cats[c])} · ${esc(DB.types[g.t][2])}</h3>
 <p>${pill(g.a)}　${DB.reasons[g.r]}</p>
 <p>标注 ${r[3].length} 段，有效 ${secs(r[21])} 秒。与本类训练中心的余弦为 ${r[11].toFixed(3)}。${r[12]>=0?'最近外类为 '+esc(DB.cats[r[12]])+'，余弦为 '+r[13].toFixed(3)+'。':''}</p>
 <button onclick="openExample(${a})">查看对应气泡 →</button></div>`
 paintSpecs()
}
function openExample(a){
 const [s,c,r]=DB.cases[a]
 Object.assign(U,{s,c,axis:'source',unchecked:false,status:-1,why:'',sep:false,zoom:'',active:atlas.get(r[2]).t})
 location.hash='bubbles'
}
