// Bulk Card Editor v1.3 | 酒馆助手全局脚本
// 仅修改明确勾选的角色卡元数据及所选角色的本地标签。
(() => {
  'use strict';
  const BUTTON = '批量编辑角色资料';
  const HOST_ID = 'st-bulk-card-editor-v13';
  const win = window.parent;
  const doc = win.document;
  const context = () => win.SillyTavern?.getContext?.() ?? globalThis.SillyTavern?.getContext?.();
  let host, busy = false, detachViewport = null;
  const creatorOf = c => String(c?.data?.creator ?? c?.creator ?? '');
  const arrayTags = x => Array.isArray(x) ? x.filter(t => typeof t === 'string') : typeof x === 'string' ? x.split(',').map(t => t.trim()).filter(Boolean) : [];
  async function request(path, body, json = true) {
    const ctx = context();
    if (!ctx || typeof ctx.getRequestHeaders !== 'function') throw new Error('无法读取酒馆请求接口，请检查酒馆助手版本。');
    const headers = new win.Headers(ctx.getRequestHeaders());
    headers.set('Content-Type', 'application/json');
    const res = await win.fetch('/api/characters/' + path, {method:'POST', headers, credentials:'same-origin', body:JSON.stringify(body), cache:'no-store'});
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0,180));
    return json ? res.json() : undefined;
  }
  function tagsOf(c, ctx) {
    const names = new Map((Array.isArray(ctx?.tags) ? ctx.tags : []).map(t => [String(t.id), String(t.name)]));
    const local = (ctx?.tagMap ?? ctx?.tag_map)?.[c.avatar];
    return [...new Set([...arrayTags(c?.data?.tags), ...arrayTags(c?.tags), ...(Array.isArray(local) ? local.map(id => names.get(String(id))).filter(Boolean) : [])])];
  }
  const unique = a => [...new Set(a)];
  const norm = x => String(x).trim().toLowerCase();
  const parseTags = x => unique(x.split(/[,，\n]+/).map(t=>t.trim()).filter(Boolean));
  const eq = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const fieldNames = {creator:'创作者',creator_notes:'创作者注释',character_version:'角色版本',tags:'卡内标签',localTags:'酒馆标签'};
  function localState(avatar,ctx=context()) {
    const map=ctx?.tagMap ?? ctx?.tag_map;
    if(!Array.isArray(ctx?.tags) || !map || typeof ctx.saveSettingsDebounced!=='function') return null;
    const ids=Array.isArray(map[avatar]) ? [...map[avatar]] : [];
    return {ids, names:ids.map(id=>ctx.tags.find(t=>String(t.id)===String(id))?.name ?? null)};
  }
  function snapshot(c,avatar) {
    return {avatar,name:String(c.data?.name??c.name??''),creator:creatorOf(c),creator_notes:String(c.data?.creator_notes??c.creatorcomment??''),character_version:String(c.data?.character_version??c.character_version??''),tags:arrayTags(c.data?.tags??c.tags),localTags:localState(avatar)};
  }
  function tagOperation(old, mode, values) {
    const wanted=new Set(values.map(norm));
    if(mode==='replace') return [...values];
    if(mode==='remove') return old.filter(t=>!wanted.has(norm(t)));
    const result=[...old], existing=new Set(old.map(norm));
    for(const t of values) if(!existing.has(norm(t))) {result.push(t);existing.add(norm(t));}
    return result;
  }
  function localPlan(old, mode, values) {
    if(!old) throw new Error('当前酒馆未暴露本地标签接口。');
    const wanted=new Set(values.map(norm));
    const ids=mode==='replace'?[]:old.ids.filter((id,i)=>mode!=='remove'||old.names[i]===null||!wanted.has(norm(old.names[i])));
    const names=mode==='remove'?[]:values.filter(t=>mode==='replace'||!old.names.some(n=>n!==null&&norm(n)===norm(t)));
    return {ids,names};
  }
  function writeLocal(avatar,plan) {
    const ctx=context(), map=ctx?.tagMap??ctx?.tag_map;
    if(!localState(avatar,ctx)) throw new Error('本地标签接口不可用。');
    const ids=[...plan.ids];
    for(const name of plan.names) {
      let tag=ctx.tags.find(t=>norm(t.name)===norm(name));
      if(!tag) {
        if(typeof ctx.uuidv4!=='function') throw new Error('当前版本不支持创建新标签。');
        tag={id:ctx.uuidv4(),name,folder_type:'NONE',sort_order:Math.max(0,...ctx.tags.map(t=>Number(t.sort_order)||0))+1,color:'',color2:'',create_date:Date.now(),is_hidden_on_character_card:false};ctx.tags.push(tag);
      }
      ids.push(tag.id);
    }
    map[avatar]=unique(ids);ctx.saveSettingsDebounced();
    if(!eq(localState(avatar,ctx).ids,unique(ids))) throw new Error('本地标签内存校验失败。');
  }
  function verifyCard(raw, changes, source) {
    if (!raw || !raw.data || typeof raw.data !== 'object') throw new Error(source+'：未读取到有效的角色卡数据。');
    for (const [field,value] of Object.entries(changes)) {
      if(field==='localTags') continue;
      if(!eq(raw.data[field],value)) throw new Error(`${source}：${fieldNames[field]}未保存。预期 ${JSON.stringify(value)}，实际 ${JSON.stringify(raw.data[field])}`);
    }
  }
  async function edit(card, changes) {
    const fields=Object.entries(changes).filter(([k])=>k!=='localTags');
    for(const [field,value] of fields) {
      await request('edit-attribute',{avatar_url:card.avatar,ch_name:card.name,field,value},false);
      if(field==='creator_notes') {
        const read=await request('get',{avatar_url:card.avatar});
        if(Object.prototype.hasOwnProperty.call(read,'creatorcomment') && read.creatorcomment!==value) await request('edit-attribute',{avatar_url:card.avatar,ch_name:card.name,field:'creatorcomment',value},false);
      }
    }
    const read=await request('get',{avatar_url:card.avatar});
    if(fields.length) {
      verifyCard(read,changes,'服务器读取');
      const exported=await request('export',{avatar_url:card.avatar,format:'json'});
      verifyCard(exported,changes,'导出校验');
      // Update the loaded character's metadata without replacing chat or card content.
      const cached=context()?.characters?.find(c=>c.avatar===card.avatar);
      if(cached) {
        if(!cached.data) cached.data={};
        for(const [k,v] of fields) {cached.data[k]=v;cached[k]=v;}
        if('creator_notes' in changes) cached.creatorcomment=changes.creator_notes;
        if(typeof read.json_data==='string') cached.json_data=read.json_data;
      }
    }
    if(changes.localTags) writeLocal(card.avatar,changes.localTags);
    return snapshot(read,card.avatar);
  }
  function close() { if (!busy) { detachViewport?.(); detachViewport = null; host?.remove(); host = null; } }
  async function open() {
    if (busy || doc.getElementById(HOST_ID)) return;
    host = doc.createElement('div'); host.id = HOST_ID;
    // Use the visible viewport, including Safari's changing toolbar and keyboard.
    Object.assign(host.style,{position:'fixed',top:'0',left:'0',margin:'0',padding:'0',border:'0',display:'block',zIndex:'2147483646',overflow:'hidden'});
    const viewport = win.visualViewport;
    const fitViewport = () => {
      if (!host) return;
      const w = viewport?.width || win.innerWidth;
      const h = viewport?.height || win.innerHeight;
      Object.assign(host.style,{left:`${viewport?.offsetLeft || 0}px`,top:`${viewport?.offsetTop || 0}px`,width:`${w}px`,height:`${h}px`});
    };
    win.addEventListener('resize',fitViewport);
    viewport?.addEventListener('resize',fitViewport);
    viewport?.addEventListener('scroll',fitViewport);
    detachViewport = () => {win.removeEventListener('resize',fitViewport);viewport?.removeEventListener('resize',fitViewport);viewport?.removeEventListener('scroll',fitViewport);};
    fitViewport();
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>
      *{box-sizing:border-box}
      .back{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#0009;padding:12px;font:14px/1.5 system-ui,sans-serif;color:#F9F2F3;overflow:hidden;overscroll-behavior:contain}
      .panel{background:#191819;border:1px solid #52484c;border-radius:16px;width:min(560px,100%);height:100%;max-height:850px;min-height:0;display:flex;flex-direction:column;box-shadow:0 12px 50px #0008;overflow:hidden;flex:none}
      .top,.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .top{justify-content:space-between;padding:10px 14px;border-bottom:1px solid #494248;flex:none}
      .scroll{flex:1 1 0;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y;padding:12px 14px;display:flex;flex-direction:column;gap:10px;scroll-padding:12px}
      .scroll>*{flex-shrink:0;min-width:0}
      .footer{padding:10px 14px;border-top:1px solid #494248;flex:none;background:#191819}
      h2{font-size:18px;margin:0} button,input,select,textarea{font:inherit;border:1px solid #665a60;border-radius:8px;background:#292629;color:#F9F2F3;padding:8px 10px;min-height:40px}
      input:not([type=checkbox]),select,textarea{width:100%;min-width:0;font-size:16px} button{cursor:pointer} button:disabled{opacity:.4;cursor:default} button.primary{background:#7E2639;border-color:#a34c62} button.x{min-width:40px;font-size:20px;line-height:1} label{display:block} textarea{min-height:70px;resize:vertical} .field{border:1px solid #494248;padding:8px;border-radius:9px} .field>label{display:flex;gap:7px;align-items:center;margin-bottom:5px} .field input[type=checkbox]{min-height:0;width:18px;height:18px;accent-color:#a54e66} .muted,small{color:#c1b4ba}
      .list{min-height:80px;border:1px solid #494248;border-radius:9px} .item{display:flex;gap:10px;align-items:center;padding:9px;border-bottom:1px solid #353035;cursor:pointer} .item:last-child{border:0} .item input{accent-color:#a54e66;width:20px;height:20px;min-height:0;flex:none} .info{min-width:0;flex:1;overflow-wrap:anywhere} .info small{display:block} .status{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;max-height:96px;overflow:auto;margin-bottom:6px;color:#F9F2F3}.footer .row{flex-wrap:nowrap}.footer button{min-width:0} .confirm{border:1px solid #a34c62;padding:10px;border-radius:8px} .confirm pre{overflow-wrap:anywhere;white-space:pre-wrap;font:inherit;margin:6px 0} [hidden]{display:none!important} .fill{flex:1}
      @media(max-width:480px){.back{padding:6px}.panel{border-radius:12px}.top,.footer{padding:8px 10px}.scroll{padding:10px}.top h2{font-size:16px}}
      @media(max-height:360px){.back{padding:2px}.top,.footer{padding:4px 8px}.top h2{font-size:14px}.top button,.footer button{min-height:32px;padding:4px 8px}}
      </style><div class="back"><section class="panel" role="dialog" aria-modal="true" aria-label="批量编辑角色资料"><div class="top"><h2>批量编辑角色资料 v1.3</h2><button class="x" id="close" aria-label="关闭">×</button></div><div class="scroll" id="scroll"><div class="muted">只修改勾选的字段 · 不消耗模型额度</div><div class="field"><label><input type="checkbox" id="doCreator">修改创作者</label><input id="author" placeholder="新创作者（留空表示清空）" autocomplete="off"></div><div class="field"><label><input type="checkbox" id="doNotes">修改创作者注释</label><select id="notesMode"><option value="replace">覆盖原注释</option><option value="append">追加到原注释</option></select><textarea id="notes" placeholder="支持多行，覆盖模式留空表示清空"></textarea></div><div class="field"><label><input type="checkbox" id="doVersion">修改角色版本</label><input id="version" placeholder="例如 1.0.0"></div><div class="field"><label><input type="checkbox" id="doTags">修改标签</label><select id="tagMode"><option value="append">追加（保留旧标签）</option><option value="remove">移除指定标签</option><option value="replace">覆盖全部标签</option></select><textarea id="newTags" placeholder="逗号或换行分隔多个标签"></textarea><label><input type="checkbox" id="syncLocal" checked>同时更新酒馆筛选标签</label><small>覆盖会移除所选角色原有的对应标签，不删除全局标签定义。</small></div><input id="search" placeholder="搜索角色、旧创作者或标签"><select id="tag" aria-label="按标签筛选"><option value="">全部标签</option></select><div class="row"><button id="all">全选当前筛选</button><button id="clear">清空选择</button><span class="muted" id="count"></span></div><div class="list" id="list">正在读取角色列表…</div><div class="confirm" id="confirm" hidden><strong>确认修改以下角色</strong><pre id="summary"></pre><div class="muted">请检查上方名单，再点击底部「确认写入」。</div></div></div><div class="footer"><div class="status" id="status" aria-live="polite"></div><div class="row" id="normalActions"><button id="backup">备份</button><button class="primary fill" id="review">检查并修改</button></div><div class="row" id="confirmActions" hidden><button id="cancel">返回</button><button class="primary fill" id="apply">确认写入</button></div><div class="row" id="resultActions" hidden><button id="details">查看结果</button><button class="primary fill" id="refresh">刷新酒馆</button></div></div></section></div>`;
    doc.body.append(host);
    const $ = id => root.getElementById(id);
    let cards = [], selected = new Set(), pending = null;
    const fieldControls=['doCreator','author','doNotes','notesMode','notes','doVersion','version','doTags','tagMode','newTags','syncLocal'];
    const active=()=>['doCreator','doNotes','doVersion','doTags'].some(id=>$(id).checked);
    const say = s => { $('status').textContent = s; };
    let report='';
    $('details').onclick=()=>win.alert(report);
    $('refresh').onclick=async()=>{if(!busy&&win.confirm('请确认其他页面中的角色编辑已保存。现在刷新酒馆？')){const save=context()?.saveSettingsDebounced;if(typeof save?.flush==='function') await save.flush();win.location.reload();}};
    const reveal = id => { const sc=$('scroll'), el=$(id); if(sc.contains(el)) sc.scrollTop += el.getBoundingClientRect().top-sc.getBoundingClientRect().top-12; };
    // Keep touch scrolling within the dialog, not the underlying chat.
    host.addEventListener('touchmove', e=>{if(!e.composedPath().includes($('scroll')) && e.cancelable) e.preventDefault();},{passive:false});
    const invalidate = () => { pending = null; $('confirm').hidden = true; $('confirmActions').hidden=true; $('normalActions').hidden=false; $('resultActions').hidden=true; };
    const visible = () => { const q = $('search').value.trim().toLowerCase(), t = $('tag').value; return cards.filter(c => (!t || c.tags.includes(t)) && (!q || [c.name,c.avatar,c.creator,...c.tags].join(' ').toLowerCase().includes(q))); };
    function update() {
      const v = visible(), shown = v.filter(c => selected.has(c.avatar)).length;
      $('count').textContent = `已选 ${selected.size} 张${selected.size > shown ? `（含隐藏 ${selected.size-shown} 张）` : ''} · 显示 ${v.length}`;
      $('review').disabled = busy || !selected.size || !active();
      $('backup').disabled = busy || !selected.size;
      $('all').disabled = busy || !v.length; $('clear').disabled = busy || !selected.size;
    }
    function render() {
      $('list').replaceChildren();
      for (const c of visible()) {
        const row = doc.createElement('label'); row.className = 'item';
        const check = doc.createElement('input'); check.type = 'checkbox'; check.checked = selected.has(c.avatar); check.disabled = busy;
        const info = doc.createElement('div'); info.className = 'info';
        const name = doc.createElement('div'); name.textContent = c.name;
        const sub = doc.createElement('small'); sub.textContent = `${c.creator || '未设置创作者'} · ${c.avatar}${c.tags.length ? ' · '+c.tags.join(' / ') : ''}`;
        info.append(name,sub); row.append(check,info); $('list').append(row);
        check.addEventListener('change', () => { if (check.checked) selected.add(c.avatar); else selected.delete(c.avatar); invalidate(); update(); });
      }
      if (!$('list').children.length) $('list').textContent = '没有符合条件的角色。';
      update();
    }
    function setBusy(value) {
      busy = value;
      for (const id of ['close','search','tag','cancel','apply',...fieldControls]) $(id).disabled = value;
      render();
    }
    $('close').onclick = close;
    $('search').oninput = $('tag').onchange = () => { invalidate(); render(); };
    for(const id of fieldControls) { $(id).oninput = $(id).onchange = () => { invalidate(); update(); }; }
    $('all').onclick = () => { visible().forEach(c => selected.add(c.avatar)); invalidate(); render(); };
    $('clear').onclick = () => { selected.clear(); invalidate(); render(); };
    $('cancel').onclick = invalidate;
    function downloadBackup(rows) {
      const url=win.URL.createObjectURL(new win.Blob([JSON.stringify({created_at:new Date().toISOString(),cards:rows},null,2)],{type:'application/json'}));
      const a=doc.createElement('a');a.href=url;a.download='card-metadata-backup-'+Date.now()+'.json';doc.body.append(a);a.click();a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),30000);
    }
    async function fetchSelected() {
      const rows=[];
      for(const c of cards.filter(c=>selected.has(c.avatar))) {
        const old=snapshot(await request('get',{avatar_url:c.avatar}),c.avatar);
        if(old.name!==c.name) throw new Error('角色名称已变化：'+c.name+'，请重新打开窗口。');
        rows.push(old);
      }
      return rows;
    }
    $('backup').onclick=async()=>{
      if(busy)return;invalidate();setBusy(true);
      try{downloadBackup(await fetchSelected());say('已发起资料备份下载（不是完整角色卡，也不包含聊天记录）。');reveal('status');}catch(e){say('备份失败：'+e.message);reveal('status');}finally{setBusy(false);}
    };
    const describe=v=>typeof v==='string'?(v||'（空）'):JSON.stringify(v);
    $('review').onclick=async()=>{
      if(busy||!active())return;
      const config={creator:$('doCreator').checked?$('author').value.trim():undefined,notes:$('doNotes').checked?$('notes').value:undefined,notesMode:$('notesMode').value,version:$('doVersion').checked?$('version').value.trim():undefined,tagMode:$('doTags').checked?$('tagMode').value:undefined,tags:parseTags($('newTags').value),sync:$('syncLocal').checked};
      if(config.tagMode&&config.tagMode!=='replace'&&!config.tags.length){say('追加或移除标签时，请输入至少一个标签。');reveal('status');return;}
      if(config.notesMode==='append'&&config.notes===''){say('追加注释时，请输入内容。');reveal('status');return;}
      invalidate();setBusy(true);
      try{
        const rows=await fetchSelected(),targets=[];
        for(const old of rows){
          const changes={};
          if(config.creator!==undefined&&old.creator!==config.creator) changes.creator=config.creator;
          if(config.notes!==undefined){const value=config.notesMode==='append'?[old.creator_notes,config.notes].filter(Boolean).join('\n\n'):config.notes;if(value!==old.creator_notes)changes.creator_notes=value;}
          if(config.version!==undefined&&old.character_version!==config.version)changes.character_version=config.version;
          if(config.tagMode){const next=tagOperation(old.tags,config.tagMode,config.tags);if(!eq(next,old.tags))changes.tags=next;
            if(config.sync){const plan=localPlan(old.localTags,config.tagMode,config.tags);if(!eq(plan.ids,old.localTags.ids)||plan.names.length){const ctx=context();if(plan.names.some(n=>!ctx.tags.some(t=>norm(t.name)===norm(n)))&&typeof ctx.uuidv4!=='function')throw new Error('当前版本无法创建新标签；请先在酒馆创建标签或取消同步。');changes.localTags=plan;}}
          }
          if(Object.keys(changes).length)targets.push({old,changes});
        }
        if(!targets.length){say('没有需要修改的资料。');reveal('status');return;}
        pending={targets};
        $('summary').textContent=`共 ${targets.length} 张。空值会清空所选字段。\n`+targets.map(({old,changes})=>`${old.name} [${old.avatar}]\n`+Object.entries(changes).map(([k,v])=>`${fieldNames[k]}：${describe(k==='localTags'?old.localTags.names:old[k])} → ${describe(k==='localTags'?unique([...v.ids.map(id=>old.localTags.names[old.localTags.ids.indexOf(id)]??id),...v.names]):v)}`).join('\n')).join('\n\n');
        $('confirm').hidden=false;$('normalActions').hidden=true;$('confirmActions').hidden=false;reveal('confirm');say('尚未修改！请点击底部「确认写入」完成保存。');
      }catch(e){say('读取或检查失败：'+e.message);reveal('status');}finally{setBusy(false);}
    };
    $('apply').onclick=async()=>{
      if(!pending||busy)return;
      const {targets}=pending;invalidate();setBusy(true);let ok=0,failed=[],completed=[];
      try{
        for(let i=0;i<targets.length;i++){
          const {old,changes}=targets[i];say(`正在处理 ${i+1}/${targets.length}：${old.name}\n成功 ${ok} · 失败 ${failed.length}`);
          try{
            const fresh=snapshot(await request('get',{avatar_url:old.avatar}),old.avatar);
            if(fresh.name!==old.name||Object.keys(changes).some(k=>!eq(fresh[k],old[k])))throw new Error('资料在确认后发生变化，未写入；请重新检查。');
            const after=await edit(old,changes);const c=cards.find(x=>x.avatar===old.avatar);if(c){c.creator=after.creator;c.tags=unique([...after.tags,...(after.localTags?.names??[]).filter(Boolean)]);}completed.push(`${old.name}：${Object.keys(changes).map(k=>fieldNames[k]+' → '+describe(k==='localTags'?after.localTags?.names:after[k])).join('；')}`);ok++;
          }catch(e){failed.push(`${old.name} [${old.avatar}]：${e.message||e}`);}
        }
      }finally{
        setBusy(false);
        report=`处理结束：成功 ${ok} 张，失败或部分写入 ${failed.length} 张。\n${completed.join('\n')}\n${failed.join('\n')}\n卡内字段已进行服务器读取与导出校验；本地标签仅校验内存并请求保存。失败的卡可能已有部分写入。`;
        say(`写入结束：成功 ${ok} 张 / 失败 ${failed.length} 张。${failed.length?' '+failed[0]:' 请查看结果，确认后刷新酒馆。'}`);
        $('normalActions').hidden=true;$('resultActions').hidden=false;
        win.alert(report);
      }
    };
    setBusy(true);
    try {
      const raw = await request('all',{});
      if (!Array.isArray(raw)) throw new Error('角色列表格式异常。');
      const ctx=context();
      cards=raw.filter(c=>c && typeof c.avatar==='string' && c.avatar && (c.name||c.data?.name)).map(c=>({avatar:c.avatar,name:String(c.name||c.data.name),creator:creatorOf(c),tags:tagsOf(c,ctx)})).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
      const tags=[...new Set(cards.flatMap(c=>c.tags))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
      for(const t of tags){const option=doc.createElement('option');option.value=t;option.textContent=t;$('tag').append(option);}
      say(`已读取 ${cards.length} 张角色卡。请选择自己制作或有权修改的角色卡。`);
    } catch(e) { say('读取失败：'+(e.message||e)); }
    finally {setBusy(false);}
  }
  if (typeof appendInexistentScriptButtons === 'function') appendInexistentScriptButtons([{name:BUTTON,visible:true}]);
  else if (typeof replaceScriptButtons === 'function') replaceScriptButtons([{name:BUTTON,visible:true}]);
  eventOn(getButtonEvent(BUTTON), () => { open().catch(e=>{busy=false;close();win.alert('批量角色资料工具：'+e.message);}); });
  window.addEventListener('pagehide',()=>{detachViewport?.();detachViewport=null;host?.remove();host=null;});
})();
