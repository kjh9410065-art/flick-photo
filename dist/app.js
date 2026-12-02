import {readDraft, saveDraft, deleteDraft, draftOperation} from './drafts.js?v=3.3';
import {draftAssets, restoreAssets} from './assets.js?v=3.3';
import {setupHome} from './home-ui.js?v=3.4';
import {extractPalette} from './palette.js?v=3.4';
import {zip} from './zip.js';
import {clone,defaults,outputDimensions,loadImage,renderImage,MAX_PIXELS,supportedFormats,outputName} from './engine.js?v=3.3';
import {setupAdvanced} from './advanced-ui.js?v=3.3';

const $=id=>document.getElementById(id);
const toolGroups=[['기본 편집',[['convert','변환','FORMAT'],['compress','압축','QUALITY'],['resize','크기 조절','DIMENSIONS'],['crop','자르기','REFRAME'],['rotate','회전·반전','TRANSFORM']]],['사진 보정',[['adjust','색상 보정','COLOR'],['filters','필터','LOOKS'],['detail','선명·흐림','DETAIL'],['palette','색상 추출','PALETTE']]],['꾸미기',[['text','텍스트','TYPOGRAPHY'],['watermark','워터마크','WATERMARK'],['frame','테두리·배경','FRAME'],['regions','모자이크','REGIONS'],['collage','이미지 합치기','COLLAGE']]],['작업 관리',[['batch','일괄 처리','BATCH EXPORT'],['history','실행 취소','HISTORY'],['restore','원본 복원','RESTORE'],['export','내보내기','EXPORT']]]];
const tools=toolGroups.flatMap(g=>g[1]);let advanced,homeControls,formatSupport=['image/jpeg','image/png'];
const items=[];let activeId=null,currentTool='convert',pendingTool=null,busy=false,comparing=false,zoom=1,fitMode=true,displaySize={w:1,h:1},previewUrl=null,previewVersion=0,previewTimer=null,zipUrl=null,cropDraft=null,cropRatio=0,gesture=null,liveField=false;
const active=()=>items.find(i=>i.id===activeId);
const selected=()=>items.filter(i=>i.selected);
const size=n=>n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(2)} MB`;
const icon=name=>{if(!document.getElementById('i-'+name)){const paths={adjust:'M4 7h16M4 17h16M9 3v8m6 2v8',filters:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',detail:'M12 3a9 9 0 1 0 0 18V3m0 0a9 9 0 0 1 0 18',palette:'M12 3a9 9 0 1 0 0 18c2 0 3-2 5-2a2 2 0 0 0 0-4h-2a2 2 0 0 1-2-2c0-2 2-3 2-5 0-1-1-2-3-2z',text:'M4 4h16M12 4v16M8 20h8',watermark:'M4 4h16v16H4zM4 16l5-5 4 4 3-7 4 8',frame:'M3 3h18v18H3zM7 7h10v10H7z',regions:'M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h6v6h-6z',collage:'M3 3h18v18H3zM12 3v18M12 12h9',history:'M4 4v7h7M4 11c2-8 16-8 16 2 0 5-5 8-10 6',restore:'M4 4v6h6M4 10a8 8 0 1 1 0 6',zip:'M5 3h14v18H5zM11 3v3h2v3h-2v3h2v5h-3v-4',export:'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4'};const s=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS('http://www.w3.org/2000/svg','path');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');p.setAttribute('d',paths[name]||paths.frame);s.append(p);return s;}const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href',`#i-${name}`);svg.setAttribute('aria-hidden','true');svg.append(use);return svg;};
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const status=text=>$('status').textContent=text;
const notice=text=>{$('notice-text').textContent=text;$('notice').hidden=!text;};
const mobile=()=>matchMedia('(max-width:640px)').matches;
function clearZip(){if(zipUrl)URL.revokeObjectURL(zipUrl);zipUrl=null;$('zip-download').hidden=true;$('zip-download').removeAttribute('href');}
function discard(item){if(item.result){URL.revokeObjectURL(item.result.url);item.stale=true;}item.result=null;item.error='';clearZip();if(item.id===activeId)updateStats();}
function showStudio(){$('landing').hidden=true;$('studio').hidden=false;$('return-studio').hidden=true;document.body.classList.add('editing');requestAnimationFrame(()=>{fitMode=true;refresh();});}
function showHome(){$('landing').hidden=false;$('studio').hidden=true;$('return-studio').hidden=false;document.body.classList.remove('editing');window.scrollTo(0,0);}
function panel(open){$('studio').classList.toggle('panel-open',open);$('toggle-panel').setAttribute('aria-expanded',String(open));if(open&&mobile())setTimeout(()=>$('tool-title').scrollIntoView({block:'nearest'}),20);}
function historyPush(item,before){if(JSON.stringify(before)===JSON.stringify(item.settings))return;item.history.push(before);if(item.history.length>50)item.history.shift();item.future=[];}
function change(fn,message='편집 설정이 변경됐습니다. 내보내기에서 실제 결과를 확인하세요.'){
  const item=active();if(!item||busy)return;const before=clone(item.settings);fn(item.settings);if(!liveField)historyPush(item,before);discard(item);status(message);if(liveField){updateStats();schedulePreview();const p=$('output-plan');if(p){try{const d=outputDimensions(item);p.textContent=`출력 예정 ${d.w} × ${d.h} px`;}catch(e){p.textContent=e.message;}}}else refresh();
}
function undo(redo=false){const i=active();if(!i||busy)return;const from=redo?i.future:i.history,to=redo?i.history:i.future;if(!from.length)return;to.push(clone(i.settings));i.settings=from.pop();discard(i);cropDraft=null;status(redo?'다시 실행했습니다.':'실행 취소했습니다.');refresh();}
function reset(){const i=active();if(!i||busy)return;change(s=>Object.assign(s,defaults(i.w,i.h,outputMime(i.file.type))),'모든 편집을 원본 설정으로 복원했습니다. 실행 취소로 되돌릴 수 있어요.');cropDraft=null;refresh();}
function setTool(name){if(busy)return;currentTool=name;cropDraft=null;comparing=false;if(name==='crop'&&active())cropDraft=clone(active().settings.crop||{x:0,y:0,w:active().w,h:active().h});panel(true);fitMode=true;refresh();$('tool-settings').scrollTop=0;requestAnimationFrame(()=>document.querySelector('.tool-button.active')?.scrollIntoView({block:'nearest',inline:'nearest'}));}
function chooseItem(item){if(busy)return;activeId=item.id;cropDraft=null;if(currentTool==='crop')cropDraft=clone(item.settings.crop||{x:0,y:0,w:item.w,h:item.h});fitMode=true;refresh();}
function removeItems(list){if(busy)return;for(const i of list){discard(i);URL.revokeObjectURL(i.url);items.splice(items.indexOf(i),1);}if(!active())activeId=items[0]?.id||null;advanced?.clean();if(!items.length){previewVersion++;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;$('preview-image').removeAttribute('src');$('before-image').removeAttribute('src');refresh();}else refresh();status('선택한 이미지를 제거했습니다.');}

async function addFiles(files){
  if(busy)return;busy=true;const errors=[];let uploaded=0;const count=files.length;let total=items.reduce((s,i)=>s+i.file.size,0);lockUI();$('dropzone').setAttribute('aria-busy','true');$('studio').setAttribute('aria-busy','true');
  try{await formatsReady;for(const file of files){$('upload-status').textContent=`${++uploaded}/${count} 이미지 읽는 중…`;status(`${uploaded}/${count} 이미지 읽는 중 · ${file.name}`);
    if(items.length>=20){errors.push('최대 20장까지 선택할 수 있습니다.');break;}
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)){errors.push(`${file.name}: JPG, PNG, WebP만 지원합니다.`);continue;}
    if(file.size>30*1048576||total+file.size>120*1048576){errors.push(`${file.name}: 파일당 30 MB, 합계 120 MB 이하로 선택해 주세요.`);continue;}
    let url;
    try{const sourceBlob=new Blob([await file.arrayBuffer()],{type:file.type});url=URL.createObjectURL(sourceBlob);const im=await loadImage(url);const w=im.naturalWidth,h=im.naturalHeight;if(w*h>MAX_PIXELS)throw Error('이미지당 최대 4천만 화소까지 지원합니다.');
      const item={id:crypto.randomUUID(),file:new File([sourceBlob],file.name,{type:file.type,lastModified:file.lastModified}),url,w,h,settings:defaults(w,h,outputMime(file.type)),history:[],future:[],selected:true,result:null,error:'',processing:false};items.push(item);total+=file.size;if(!activeId)activeId=item.id;
    }catch(e){URL.revokeObjectURL(url);errors.push(`${file.name}: ${e.message}`);}
  }}finally{busy=false;$('dropzone').removeAttribute('aria-busy');$('studio').removeAttribute('aria-busy');$('upload-status').textContent=errors.length?'파일을 확인하고 다시 선택해 주세요.':`${uploaded}장 읽기 완료 · 이미지가 외부로 전송되지 않았습니다.`;$('files').value='';notice(errors.join('\n'));if(items.length){currentTool=pendingTool||currentTool;pendingTool=null;showStudio();status(`${items.length}장 준비됨 · 도구를 선택해 편집하세요.`);}lockUI();}
}
async function demo(){if(busy)return;if(items.length>=20){notice('샘플을 추가하려면 이미지를 19장 이하로 줄여 주세요.');return;}const before=items.length;busy=true;lockUI();try{const im=await loadImage('/assets/studio-demo.webp'),c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext('2d').drawImage(im,0,0);const blob=await new Promise(r=>c.toBlob(r,'image/png'));c.width=c.height=1;if(!blob)throw Error('데모 이미지를 준비하지 못했습니다.');busy=false;await addFiles([new File([blob],'FLiCK-샘플-Terracotta.png',{type:'image/png'})]);if(items.length>before){items.at(-1).sample=true;chooseItem(items.at(-1));}status('AI 생성 데모 이미지입니다. 모든 편집 도구를 자유롭게 사용해 보세요.');}catch(e){busy=false;notice(e.message);}finally{lockUI();}}

function lockUI(){document.querySelectorAll('[data-upload],#try-demo,[data-sample],[data-open-studio],[data-start-tool],#home,#return-studio,#undo,#redo,#reset,#top-export,#process,#batch-process,#make-zip,#select-all,#remove-selected,.tool-button,#tool-settings input,#tool-settings select,#tool-settings textarea,#tool-settings button,.thumb button,.thumb input').forEach(e=>e.disabled=busy);for(const id of ['draft-save','draft-load','draft-delete','draft-clear']){const button=$(id);if(button)button.disabled=busy||button.dataset.unavailable==='true';}if(!busy){const i=active();for(const id of ['reset','top-export','process','view-edit','view-compare','zoom-in','zoom-out','fit','select-all'])$(id).disabled=!i;$('undo').disabled=!i?.history.length;$('redo').disabled=!i?.future.length;const q=$('quality');if(q)q.disabled=i?.settings.mime==='image/png'||Boolean(i?.settings.targetBytes);$('make-zip').disabled=!selected().some(i=>i.result);$('batch-process').disabled=!selected().length;$('remove-selected').disabled=!selected().length;}}
function renderThumbs(){
  $('select-all').textContent=items.length&&items.every(i=>i.selected)?'선택 해제':'전체 선택';$('image-count').textContent=items.length;$('selection-count').textContent=`${selected().length}장 선택`;$('thumbnails').replaceChildren();
  for(const i of items){const card=el('div',undefined,`thumb${i.id===activeId?' active':''}`);const check=el('input');check.type='checkbox';check.checked=i.selected;check.className='thumb-select';check.setAttribute('aria-label',`${i.file.name} 일괄 선택`);check.onchange=()=>{i.selected=check.checked;clearZip();renderThumbs();if(['batch','collage','watermark'].includes(currentTool))renderSettings();lockUI();};
    const btn=el('button');btn.setAttribute('aria-label',`${i.file.name} 편집`);btn.setAttribute('aria-pressed',String(i.id===activeId));const im=el('img');im.src=i.url;im.alt='';const info=el('span',undefined,'thumb-info');info.append(el('strong',(i.sample?'샘플 · ':'')+i.file.name));info.append(el('small',i.processing?'처리 중…':i.error?'처리 실패':i.result?`${size(i.result.blob.size)} · 완료`:`${i.w}×${i.h}`,i.result?'done':i.error?'error':''));btn.append(im,info);btn.onclick=()=>chooseItem(i);
    const remove=el('button','×','thumb-remove icon-button');remove.setAttribute('aria-label',`${i.file.name} 제거`);remove.onclick=()=>removeItems([i]);card.append(check,btn,remove);$('thumbnails').append(card);
  }
}
function field(labelText,id,value,onChange,{type='number',min=1,max=12000}={}){const label=el('label',labelText,'field'),input=el('input');input.type=type;input.id=id;input.value=value;if(type==='number'){input.min=min;input.max=max;input.step='1';}let baseline=null;const owner=active();input.oninput=()=>{if(!baseline)baseline=clone(owner.settings);liveField=true;try{onChange(type==='number'?Number(input.value):input.value);}finally{liveField=false;}};const finish=()=>{if(!baseline)return;historyPush(owner,baseline);baseline=null;if(!busy){updateStats();renderThumbs();lockUI();}};input.onchange=finish;input.onblur=finish;label.append(input);return label;}
function checkbox(labelText,id,checked,fn){const l=el('label',undefined,'check-field'),input=el('input');input.type='checkbox';input.id=id;input.checked=checked;input.onchange=()=>fn(input.checked);l.append(input,document.createTextNode(labelText));return l;}
function selectField(labelText,id,options,value,fn){const l=el('label',labelText,'field'),s=el('select');s.id=id;for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}s.value=String(value);s.onchange=()=>fn(s.value);l.append(s);return l;}
function action(text,fn,cls='button ghost full'){const b=el('button',text,cls);b.onclick=fn;return b;}
const hint=text=>el('p',text,'small muted');
function formatControl(){const s=active().settings;return selectField('출력 형식','format',[['image/jpeg','JPG · 사진에 적합'],['image/png','PNG · 무손실 / 투명'],['image/webp','WebP · 효율적인 웹 이미지']].filter(o=>formatSupport.includes(o[0])),s.mime,v=>change(s=>{s.mime=v;}));}
function qualityControl(){const item=active(),l=el('label','이미지 품질','field'),out=el('output',`${item.settings.quality}%`),input=el('input');out.id='quality-value';input.id='quality';input.type='range';input.min=1;input.max=100;input.value=item.settings.quality;input.disabled=item.settings.mime==='image/png'||Boolean(item.settings.targetBytes);let before=null;
  input.oninput=()=>{if(!before)before=clone(item.settings);item.settings.quality=Number(input.value);out.value=`${input.value}%`;discard(item);schedulePreview();updateStats();};input.onchange=()=>{if(before)historyPush(item,before);before=null;status('품질 설정을 바꿨습니다. 실제 용량은 처리 후 확인하세요.');refresh();};l.append(out,input);return l;}
function formatNote(){const i=active();if(!formatSupport.includes(i.file.type))return hint('이 브라우저는 원본 형식 인코딩을 지원하지 않습니다. 지원되는 출력 형식을 선택하세요.');return hint(active().settings.mime==='image/png'?'PNG는 무손실 인코딩으로 품질 슬라이더를 적용하지 않습니다. 용량 감소를 보장하지 않습니다.':active().settings.mime==='image/jpeg'?'투명한 영역은 흰색으로 합성합니다. 낮은 품질에서는 이미지가 뭉개질 수 있어요.':'투명 배경을 유지합니다. 실제 용량은 이미지와 브라우저에 따라 달라져요.');}
function renderSettings(){const i=active();if(!i)return;const s=i.settings,t=tools.find(t=>t[0]===currentTool);$('tool-title').textContent=t[1];$('tool-kicker').textContent=t[2];const p=$('tool-settings');p.replaceChildren();
  if(['convert','compress'].includes(currentTool)){p.append(hint(currentTool==='convert'?'파일이 쓰일 곳에 맞는 형식으로 바꾸세요.':'품질과 용량 사이의 균형을 직접 찾아보세요.'),formatControl(),qualityControl(),formatNote());if(currentTool==='compress')p.append(...compressionControls(i),el('div','미리보기는 편집 확인용입니다. 내보내기 후 실제 용량과 원본 대비 변화를 표시합니다.','tool-info'));}
  if(currentTool==='resize'){
    p.append(presetControls());
    p.append(hint('크기와 비율을 조절합니다. 캔버스에 변경 내용을 미리 보여드려요.'),checkbox('출력 크기 조절 사용','resize',s.resize,v=>change(s=>s.resize=v)),selectField('조절 방식','resize-mode',[['pixels','픽셀 기준'],['percent','비율 (%) 기준']],s.resizeMode,v=>change(s=>s.resizeMode=v)));
    if(s.resizeMode==='pixels'){const row=el('div',undefined,'field-row');row.append(field('가로 (px)','width',s.width,v=>change(s=>s.width=v)),el('span','×'),field('세로 (px)','height',s.height,v=>change(s=>s.height=v)));p.append(row,checkbox('원본 비율 유지','lock',s.lock,v=>change(s=>s.lock=v)),hint('비율 유지 시 자르기·회전 이후 이미지를 지정한 가로·세로 영역 안에 맞춥니다.'));
    }else{p.append(field('크기 비율 (%)','percent',s.percent,v=>change(s=>s.percent=v),{min:1,max:400}));const presets=el('div',undefined,'option-buttons');for(const n of [25,50,100])presets.append(action(`${n}%`,()=>change(s=>{s.resize=true;s.percent=n;}),s.percent===n?'active':''));p.append(presets);}
    try{const d=outputDimensions(i);const plan=el('div',`출력 예정 ${d.w} × ${d.h} px`,'tool-info');plan.id='output-plan';p.append(plan);}catch(e){p.append(hint(e.message));}
    p.append(hint('각 변 최대 12000px · 최대 4천만 화소. 확대하면 선명도가 낮아질 수 있습니다.'));
  }
  if(currentTool==='crop'){
    if(!cropDraft)cropDraft=clone(s.crop||{x:0,y:0,w:i.w,h:i.h});p.append(hint('원본 위를 드래그해 새 영역을 만들거나 모서리 핸들을 조절하세요.'),selectField('자르기 비율','crop-ratio',[[0,'자유 비율'],[1,'1:1'],[4/3,'4:3'],[16/9,'16:9'],[3/4,'3:4'],[9/16,'9:16']],cropRatio,v=>{cropRatio=Number(v);fitCropRatio();renderSettings();drawCrop();}));
    for(const pair of [[['X','x'],['Y','y']],[['가로','w'],['세로','h']]]){const row=el('div',undefined,'field-row');for(const [label,key] of pair)row.append(field(label,`crop-${key}`,cropDraft[key],v=>{cropDraft[key]=v;if(cropRatio&&key==='w')cropDraft.h=Math.max(1,Math.round(v/cropRatio));if(cropRatio&&key==='h')cropDraft.w=Math.max(1,Math.round(v*cropRatio));drawCrop();if(!liveField)renderSettings();},{min:key==='x'||key==='y'?0:1,max:key==='x'||key==='w'?i.w:i.h}));p.append(row);}
    p.append(action('자르기 적용',()=>{const temp={...s,crop:clone(cropDraft)};try{outputDimensions(i,temp);const c=clone(cropDraft);change(s=>s.crop=c,'자르기를 적용했습니다. 다른 도구에서도 결과를 확인할 수 있어요.');currentTool='convert';cropDraft=null;refresh();}catch(e){notice(e.message);}},'button primary full'),action('전체 영역으로',()=>{cropDraft={x:0,y:0,w:i.w,h:i.h};fitCropRatio();renderSettings();drawCrop();}),hint('좌표는 회전 전 원본 기준입니다. 키보드로 좌표를 직접 입력할 수 있습니다. 모서리 핸들은 방향키로 1px, Shift+방향키로 10px 이동합니다.'));
  }
  if(currentTool==='rotate'){p.append(hint('자른 영역을 시계 또는 반시계 방향으로 회전합니다.'),el('div',`${s.rotation}°`,'rotation-display'),action('↻ 시계 방향 90°',()=>change(s=>s.rotation=(s.rotation+90)%360)),action('↶ 반시계 방향 90°',()=>change(s=>s.rotation=(s.rotation+270)%360)));}
  if(currentTool==='flip'){p.append(hint('회전한 이미지의 가로·세로 축을 기준으로 반전합니다.'),action(`${s.flipX?'✓ ':''}↔ 좌우 반전`,()=>change(s=>s.flipX=!s.flipX)),action(`${s.flipY?'✓ ':''}↕ 상하 반전`,()=>change(s=>s.flipY=!s.flipY)));}
  if(currentTool==='palette'){
    p.append(hint('현재 적용된 편집 결과에서 주요 색상을 추출합니다. 사진 데이터는 브라우저 밖으로 전송되지 않습니다.'));
    const output=el('div',undefined,'palette-grid');
    const info=el('p','색상 추출을 누르면 대표 색상 6개가 표시됩니다.','small muted');
    const extract=action('현재 이미지 색상 추출',async()=>{
      if(busy||!active())return;
      const origin=active();extract.disabled=true;info.textContent='편집 이미지를 분석하고 있습니다…';output.replaceChildren();
      try{
        const rendered=await renderImage(origin,{preview:true,maxEdge:320});
        const colors=await extractPalette(rendered.blob,6);
        if(!output.isConnected||active()?.id!==origin.id||currentTool!=='palette')return;
        if(!colors.length){info.textContent='불투명한 픽셀이 없어 추출할 색상이 없습니다.';return;}
        for(const color of colors){
          const b=action(undefined,async()=>{
            try{await navigator.clipboard.writeText(color.hex);status(color.hex+' 색상 코드 복사 완료');}
            catch{status('클립보드 복사에 실패했습니다. 화면의 색상 코드를 직접 복사하세요.');}
          },'palette-sample');
          b.type='button';b.setAttribute('aria-label',color.hex+' 색상 코드 복사');
          const swatch=el('span',undefined,'palette-swatch');swatch.style.backgroundColor=color.hex;
          b.append(swatch,el('strong',color.hex),el('small',`RGB ${color.r}, ${color.g}, ${color.b}`));
          output.append(b);
        }
        const cssText=':root {\\n'+colors.map((c,i)=>`  --photo-color-${i+1}: ${c.hex};`).join('\\n')+'\\n}';
        output.append(action('팔레트 CSS 변수 복사',async()=>{
          try{await navigator.clipboard.writeText(cssText);status('팔레트 CSS 변수 복사 완료');}
          catch{status('클립보드에 접근하지 못했습니다. 색상 코드를 직접 복사하세요.');}
        },'button ghost full'));
        info.textContent='대표색은 편집된 이미지의 축소본을 분석한 근사값입니다. 색상 카드를 누르면 HEX 값이 복사됩니다.';
      }catch(error){if(output.isConnected)info.textContent='색상을 추출하지 못했습니다: '+(error?.message||'이미지 처리 오류');}
      finally{extract.disabled=false;}
    },'button primary full');
    p.append(extract,info,output);
  }
  if(currentTool==='batch'){
    const formats = [['image/jpeg','JPG'],['image/png','PNG'],['image/webp','WebP']].filter(([mime])=>formatSupport.includes(mime));
    const batchFormat = selectField('일괄 출력 형식','batch-format',formats,s.mime,()=>{});
    p.append(batchFormat,action('선택 이미지의 형식만 변경',()=>{
      const targets=selected();
      if (!targets.length || !confirm(`${targets.map(item=>item.file.name).join(', ')}의 출력 형식을 변경할까요?`)) return;
      const mime=batchFormat.querySelector('select').value;
      for (const target of targets) {
        const before=clone(target.settings);
        target.settings.mime=mime;
        historyPush(target,before);
        if (before.mime!==mime) discard(target);
      }
      refresh();
    }));
    p.append(hint(selected().map(item=>`${item.file.name} → ${item.settings.mime.split('/')[1]}`).join(' · ')||'선택한 이미지가 없습니다.'),action('실패한 선택 이미지만 재처리',()=>processItems(selected().filter(item=>item.error))));
    p.append(hint('하단 썸네일의 체크박스로 처리할 이미지를 선택하세요.'),el('div',`${selected().length} / ${items.length}장 선택됨`,'tool-info'),action('현재 출력 설정을 선택 이미지에 적용',()=>{if(!confirm(`선택한 ${selected().length}장에 현재 출력 설정을 적용할까요? 완료 결과는 다시 처리해야 합니다.`))return;const from=clone(i.settings);for(const target of selected()){if(target===i)continue;const before=clone(target.settings);for(const key of ['mime','quality','targetBytes','targetUnit','allowShrink','resize','resizeMode','width','height','percent','lock'])target.settings[key]=from[key];historyPush(target,before);discard(target);}refresh();status('출력 설정을 선택 이미지에 적용했습니다. 자르기·회전·반전은 각 이미지의 설정을 유지합니다.');}),action('선택한 이미지 처리',()=>processItems(selected()),'button primary full'),action('처리 결과 ZIP 만들기',makeZip),hint('사진마다 자르기·회전·반전은 개별 적용됩니다. ZIP에는 선택한 사진 중 처리가 완료된 파일만 포함합니다.'));
  }
  advanced?.render(currentTool,p);
  if(!['restore','history'].includes(currentTool))p.append(el('div',undefined,'settings-divider'),action('원본 복원',reset),hint('Ctrl/⌘+Z 실행 취소 · Ctrl/⌘+Shift+Z 다시 실행'));
}
// Presets store only output settings, separately from image drafts.
function presetControls() {
  const panel = el('details',undefined,'saved-presets');
  const summary = el('summary','사용자 출력 프리셋');
  const body = el('div');
  panel.append(summary,body);
  const owner = active();
  panel.ontoggle = async () => {
    if (!panel.open) return;
    const keys = ['mime','quality','resize','resizeMode','width','height','percent','lock'];
    try {
      const records = await draftOperation('readonly',store=>store.get('presets')) || [];
      if (!panel.isConnected) return;
      const picker = selectField('저장된 프리셋','saved-preset',[['','선택'],...records.map(record=>[record.id,record.name])],'',()=>{});
      const current = () => records.find(record=>record.id===picker.querySelector('select').value);
      async function edit(mutate) {
        if (busy) return;
        busy=true;
        lockUI();
        try {
          await draftOperation('readwrite',store=>{
            const request=store.get('presets');
            request.onsuccess=()=>store.put(mutate(request.result || []),'presets');
            return request;
          });
          panel.ontoggle();
        } catch { notice('프리셋을 저장할 수 없습니다. 브라우저 저장 설정을 확인하세요.'); }
        finally { busy=false;lockUI(); }
      }
      body.replaceChildren(hint('저장 버튼을 누르면 이름과 출력 설정을 이 브라우저에 보관합니다.'),picker,
        action('현재 설정 저장',()=>{
          if (busy || records.length>=30) return notice('프리셋은 최대 30개까지 저장할 수 있습니다.');
          const name=prompt('이 브라우저에 저장할 프리셋 이름을 입력하세요.')?.trim().slice(0,60);
          if (!name) return;
          const settings=Object.fromEntries(keys.map(key=>[key,owner.settings[key]]));
          edit(list=>list.length<30?[...list,{id:crypto.randomUUID(),name,settings}]:list);
        }),
        action('선택 프리셋 적용',()=>{
          const record=current();
          if (!record) return notice('프리셋을 선택하세요.');
          change(s=>Object.assign(s,record.settings,{mime:outputMime(record.settings.mime),targetBytes:0}));
        }),
        action('선택 프리셋 이름 변경',()=>{
          const record=current();
          if (!record || busy) return notice('프리셋을 선택하세요.');
          const name=prompt('새 이름',record.name)?.trim().slice(0,60);
          if (name) edit(list=>list.map(item=>item.id===record.id?{...item,name}:item));
        }),
        action('선택 프리셋 삭제',()=>{
          const record=current();
          if (record && !busy && confirm('선택한 프리셋을 삭제할까요?')) edit(list=>list.filter(item=>item.id!==record.id));
        }));
    } catch { body.replaceChildren(hint('브라우저 저장소를 사용할 수 없습니다.')); }
  };
  return panel;
}
function compressionControls(item) {
  const settings = item.settings;
  if (settings.mime === 'image/png') return [hint('PNG는 목표 용량 압축을 지원하지 않습니다. JPG 또는 WebP를 선택하세요.')];
  const mode = selectField('압축 방식', 'compression-mode', [['quality','품질 직접 설정'],['target','목표 파일 용량']], settings.targetBytes ? 'target' : 'quality',
    value => change(s => { s.targetBytes = value === 'target' ? 102400 : 0; }));
  if (!settings.targetBytes) return [mode];
  const presets = [102400,307200,512000,1048576,2097152];
  const quick = selectField('빠른 선택', 'target-preset', [...presets.map(bytes=>[bytes,size(bytes)]),['custom','직접 입력']],
    presets.includes(settings.targetBytes) ? settings.targetBytes : 'custom', value => {
      if (value === 'custom') document.getElementById('target-size').focus();
      else change(s => {s.targetBytes=Number(value);});
    });
  let unit = settings.targetUnit === 1048576 ? 1048576 : 1024;
  const amount = field('목표 용량', 'target-size', settings.targetBytes/unit, value => {
    if (value > 0 && value * unit <= 120 * 1048576) {document.getElementById('target-error').textContent='';change(s => {s.targetBytes=Math.max(1,Math.round(value*unit));});}
    else document.getElementById('target-error').textContent='0보다 크고 120 MB 이하인 용량을 입력하세요.';
  }, {min:1/unit,max:120*1048576/unit});
  amount.querySelector('input').step='any';
  const unitField = selectField('단위', 'target-unit', [[1024,'KB'],[1048576,'MB']],unit,value => {
    unit=Number(value);
    settings.targetUnit=unit;
    const input=document.getElementById('target-size');
    input.value=settings.targetBytes/unit;
    input.min=1/unit;
    input.max=120*1048576/unit;
    document.getElementById('target-error').textContent='';
  });
  const error = hint('');
  error.id='target-error';
  return [mode,quick,amount,unitField,error,checkbox('필요할 때 해상도 축소 허용','target-shrink',settings.allowShrink,
    checked=>change(s=>{s.allowShrink=checked;})),hint('목표에 맞추면 화질이 낮아질 수 있습니다. 브라우저가 생성한 실제 파일로 달성 여부를 판단합니다.')];
}
function updateStats(){const i=active();if(!i)return;const box=$('result-stats');box.replaceChildren();for(const [label,value] of [['원본',`${i.file.name} · ${i.file.type.split('/')[1]} · ${i.w}×${i.h} · ${size(i.file.size)}`],['저장',`${(i.result?.name || outputName(i,items.indexOf(i)))} · ${i.settings.mime.split('/')[1]} · ${i.result?`${i.result.w}×${i.result.h} · ${size(i.result.blob.size)}`:'처리 후 확인 가능'}`]]){const d=el('div');d.append(el('small',label),el('strong',value));box.append(d);}if(i.result){if(i.result.target)box.append(hint(`목표 ${size(i.result.target)} · ${i.result.met?'달성':'미달성 (탐색 범위에서 더 줄일 수 없음)'} · 품질 ${i.result.quality}%`));else if(i.result.quality!==null)box.append(hint(`적용 품질 ${i.result.quality}%`));const delta=(1-i.result.blob.size/i.file.size)*100;box.append(el('span',`${Math.abs(delta).toFixed(1)}% ${delta>=0?'감소':'증가'} · ${size(Math.abs(i.file.size-i.result.blob.size))}`,`delta${delta<0?' increase':''}`));}else box.append(el('span',i.error||(i.stale?'설정 변경됨 · 다시 처리해 주세요':'처리 후 실제 용량 표시'),'delta'));
  $('download').hidden=!i.result;if(i.result){$('download').href=i.result.url;$('download').download=i.result.name;}else $('download').removeAttribute('href');$('undo').disabled=busy||!i.history.length;$('redo').disabled=busy||!i.future.length;
}
function refresh(){homeControls?.selectTool(currentTool);const i=active();$('studio').classList.toggle('is-empty',!i);$('empty-studio').hidden=!!i;document.querySelectorAll('.tool-button').forEach(b=>{const on=b.dataset.tool===currentTool;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));if(on)b.closest('details').open=true;});if(!i){previewVersion++;const t=tools.find(t=>t[0]===currentTool)||tools[0];$('filename').textContent='새 이미지 작업';$('file-meta').textContent='이미지를 선택하면 편집을 시작합니다';$('tool-kicker').textContent=t[2];$('tool-title').textContent=t[1];$('empty-tool-message').textContent=`‘${t[1]}’ 도구가 준비됐어요. 이미지를 선택하면 바로 이어집니다.`;$('tool-settings').replaceChildren(hint(`선택한 도구: ${t[1]}. 먼저 이미지를 불러오세요.`),action('이미지 선택',()=>$('files').click(),'button primary full'),hint('JPG · PNG · WebP / 최대 20장. 서버로 전송되지 않습니다.'));$('result-stats').replaceChildren();$('download').hidden=true;renderThumbs();lockUI();status('이미지를 선택하거나 끌어다 놓으세요.');advanced?.draw();return;}$('filename').textContent=i.file.name;$('file-meta').textContent=`${i.sample?'샘플 이미지 · ':''}${i.w} × ${i.h} px · ${i.file.type.split('/')[1].toUpperCase()} · ${size(i.file.size)}`;document.querySelectorAll('.tool-button').forEach(b=>{b.classList.toggle('active',b.dataset.tool===currentTool);b.setAttribute('aria-pressed',String(b.dataset.tool===currentTool));if(b.dataset.tool===currentTool)b.closest('details')?.setAttribute('open','');});renderSettings();renderThumbs();updateStats();lockUI();schedulePreview();}
let previewRunning = false;
function schedulePreview() {
  clearTimeout(previewTimer);
  const version = ++previewVersion;
  previewTimer = setTimeout(async () => {
    if (previewRunning || busy || version !== previewVersion) return;
    previewRunning = true;
    try { await showPreview(version); }
    finally {
      previewRunning = false;
      if (version !== previewVersion && !busy && active()) schedulePreview();
    }
  }, 100);
}
async function showPreview(version){const i=active();if(!i)return;const crop=currentTool==='crop';$('studio').classList.toggle('cropping',crop);$('crop-box').hidden=!crop;$('before-layer').hidden=$('after-label').hidden=$('compare-line').hidden=$('compare-control').hidden=!comparing||crop;$('view-compare').disabled=crop;$('view-compare').classList.toggle('active',comparing);$('view-compare').setAttribute('aria-pressed',String(comparing));$('view-edit').classList.toggle('active',!comparing);$('view-edit').setAttribute('aria-pressed',String(!comparing));
  try{let url,w,h;if(crop){url=i.url;w=i.w;h=i.h;$('preview-label').textContent='원본 좌표에서 영역 선택';}else if(i.result){({url,w,h}=i.result);$('preview-label').textContent='처리 완료 · 실제 결과';}else{const r=await renderImage(i,{preview:true});if(version!==previewVersion)return;url=URL.createObjectURL(r.blob);if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=url;w=r.w;h=r.h;$('preview-label').textContent='편집 미리보기 · 내보내기 전';}if(version!==previewVersion)return;$('preview-image').src=url;$('before-image').src=i.url;displaySize={w,h};if(fitMode)fit();else scaleFrame();if(crop)drawCrop();updateCompare();}catch(e){if(version!==previewVersion)return;$('preview-label').textContent='설정을 확인해 주세요';status(e.message);$('preview-image').src=i.url;displaySize={w:i.w,h:i.h};fit();}
}
function scaleFrame(){const f=$('image-frame');f.style.width=`${Math.max(1,displaySize.w*zoom)}px`;f.style.height=`${Math.max(1,displaySize.h*zoom)}px`;$('zoom-value').value=`${Math.round(zoom*100)}%`;if(currentTool==='crop')drawCrop();advanced?.draw();}
function fit(){const v=$('viewport'),pad=mobile()?42:66;zoom=Math.max(.005,Math.min(1,(v.clientWidth-pad)/displaySize.w,(v.clientHeight-pad)/displaySize.h));scaleFrame();}
function updateCompare(){const n=Number($('compare').value);$('before-layer').style.clipPath=`inset(0 ${100-n}% 0 0)`;$('compare-line').style.left=`${n}%`;}
function fitCropRatio(){if(!cropRatio||!cropDraft)return;const i=active(),w=Math.min(cropDraft.w,i.w-cropDraft.x,(i.h-cropDraft.y)*cropRatio);cropDraft.w=Math.max(1,Math.floor(w));cropDraft.h=Math.max(1,Math.round(cropDraft.w/cropRatio));}
function drawCrop(){if(!cropDraft||currentTool!=='crop')return;const i=active(),c=$('crop-box');c.style.left=`${cropDraft.x/i.w*100}%`;c.style.top=`${cropDraft.y/i.h*100}%`;c.style.width=`${cropDraft.w/i.w*100}%`;c.style.height=`${cropDraft.h/i.h*100}%`;$('crop-size').textContent=`${cropDraft.w} × ${cropDraft.h}`;for(const k of ['x','y','w','h'])if($(`crop-${k}`))$(`crop-${k}`).value=cropDraft[k];}
function sourcePoint(e){const r=$('image-frame').getBoundingClientRect(),i=active();return {x:Math.round(Math.max(0,Math.min(i.w,(e.clientX-r.left)/r.width*i.w))),y:Math.round(Math.max(0,Math.min(i.h,(e.clientY-r.top)/r.height*i.h)))};}
function resizeCrop(start,p,handle){const i=active();let anchor={x:handle.includes('w')?start.x+start.w:start.x,y:handle.includes('n')?start.y+start.h:start.y};let w=Math.max(1,Math.abs(p.x-anchor.x)),h=Math.max(1,Math.abs(p.y-anchor.y));if(cropRatio){w=Math.min(w,h*cropRatio);h=w/cropRatio;}return {x:Math.round(p.x<anchor.x?anchor.x-w:anchor.x),y:Math.round(p.y<anchor.y?anchor.y-h:anchor.y),w:Math.max(1,Math.round(w)),h:Math.max(1,Math.round(h))};}
$('image-frame').onpointerdown=e=>{if(currentTool!=='crop'||busy||!cropDraft)return;e.preventDefault();const handle=e.target.closest('[data-handle]')?.dataset.handle;gesture={start:sourcePoint(e),crop:clone(cropDraft),mode:handle||($('crop-box').contains(e.target)&&!(cropDraft.w===active().w&&cropDraft.h===active().h)?'move':'new')};$('image-frame').setPointerCapture(e.pointerId);};
$('image-frame').onpointermove=e=>{if(!gesture)return;const i=active(),p=sourcePoint(e),g=gesture;if(g.mode==='move'){cropDraft.x=Math.max(0,Math.min(i.w-g.crop.w,g.crop.x+p.x-g.start.x));cropDraft.y=Math.max(0,Math.min(i.h-g.crop.h,g.crop.y+p.y-g.start.y));}else if(g.mode==='new'){let w=Math.abs(p.x-g.start.x),h=Math.abs(p.y-g.start.y);if(cropRatio){w=Math.min(w,h*cropRatio);h=w/cropRatio;}cropDraft={x:Math.round(p.x<g.start.x?g.start.x-w:g.start.x),y:Math.round(p.y<g.start.y?g.start.y-h:g.start.y),w:Math.max(1,Math.round(w)),h:Math.max(1,Math.round(h))};}else{cropDraft=resizeCrop(g.crop,p,g.mode);cropDraft.w=Math.min(cropDraft.w,i.w-cropDraft.x);cropDraft.h=Math.min(cropDraft.h,i.h-cropDraft.y);}drawCrop();};
$('image-frame').onpointerup=$('image-frame').onpointercancel=()=>gesture=null;
for(const h of document.querySelectorAll('[data-handle]'))h.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!cropDraft)return;e.preventDefault();const step=e.shiftKey?10:1,handle=h.dataset.handle,c=clone(cropDraft),x=handle.includes('w')?c.x:c.x+c.w,y=handle.includes('n')?c.y:c.y+c.h;const p={x:Math.max(0,Math.min(active().w,x+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0))),y:Math.max(0,Math.min(active().h,y+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0)))};cropDraft=resizeCrop(c,p,handle);drawCrop();};

async function processItems(list){if(busy||!list.length)return;if(currentTool==='crop'&&cropDraft&&list.includes(active())){const i=active(),next={...i.settings,crop:clone(cropDraft)};try{outputDimensions(i,next);}catch(e){notice(e.message);return;}const before=clone(i.settings);i.settings=next;historyPush(i,before);discard(i);currentTool='convert';cropDraft=null;}busy=true;previewVersion++;clearZip();panel(false);lockUI();notice('');$('progress').hidden=false;$('progress').max=list.length;$('progress').value=0;let ok=0;try{for(let n=0;n<list.length;n++){const i=list[n];discard(i);i.processing=true;renderThumbs();lockUI();status(`${n+1}/${list.length} 처리 중 · ${i.file.name}`);await new Promise(r=>setTimeout(r,20));try{const r=await renderImage(i,{progress:q=>status(`${n+1}/${list.length} · ${i.file.name} · 품질 ${q}% 탐색 중`)});const ext=i.settings.mime.split('/')[1].replace('jpeg','jpg');if(items.reduce((n,t)=>n+(t.result?.blob.size||0),0)+r.blob.size>120*1048576)throw Error('완료 결과 합계가 120 MB를 넘었습니다. 사진 수나 출력 크기를 줄여 주세요.');i.stale=false;i.result={...r,url:URL.createObjectURL(r.blob),name:outputName(i,items.indexOf(i))};ok++;}catch(e){i.error=e.message;}i.processing=false;$('progress').value=n+1;}}finally{busy=false;$('progress').hidden=true;refresh();panel(true);status(`처리 완료 · 성공 ${ok}장 / 실패 ${list.length-ok}장${ok?' · 결과를 다운로드하세요.':''}`);if(active()?.error)notice(active().error);}}
async function makeZip(){if(busy)return;const ready=selected().filter(i=>i.result);if(!ready.length){notice('선택한 이미지부터 처리해 주세요.');return;}busy=true;clearZip();lockUI();status('ZIP 파일을 만드는 중입니다…');try{const files=[];for(const i of ready)files.push({name:i.result.name,data:new Uint8Array(await i.result.blob.arrayBuffer())});const blob=zip(files);zipUrl=URL.createObjectURL(blob);$('zip-download').href=zipUrl;$('zip-download').download='FLiCK-Photo.zip';$('zip-download').hidden=false;status(`${ready.length}장 ZIP 준비 완료 · 하단 ‘ZIP 저장’을 눌러주세요.`);}catch{notice('ZIP 생성에 실패했습니다. 이미지 수를 줄이거나 개별 다운로드를 이용하세요.');}finally{busy=false;lockUI();}}
advanced=setupAdvanced({outputMime: mime=>outputMime(mime),active,items,selected,change,historyPush,discard,refresh,renderThumbs,lockUI,status,notice,schedulePreview,panel,el,field,checkbox,selectField,action,hint,formatControl,qualityControl,formatNote,updateStats,mobile,undo,reset,tool:()=>currentTool,isBusy:()=>busy,runTask:async(fn,message)=>{if(busy)return null;busy=true;lockUI();status(message);try{return await fn();}finally{busy=false;lockUI();}},addCollage:async(file)=>{const before=items.length;currentTool='convert';await addFiles([file]);if(items.length>before)chooseItem(items.at(-1));}});
for(const [groupIndex,[group,list]] of toolGroups.entries()){const section=el('details',undefined,'tool-group');section.open=true;section.dataset.group=groupIndex;section.append(el('summary',group));const container=el('div',undefined,'group-tools');for(const [name,title] of list){const b=el('button',undefined,'tool-button');b.dataset.tool=name;b.append(icon(name),el('span',title));b.onclick=()=>setTool(name);container.append(b);}section.append(container);$('tool-nav').append(section);}
const formatsReady = supportedFormats().then(list => { if (list.length) formatSupport = list; }).catch(() => {});
const outputMime = mime => formatSupport.includes(mime) ? mime : formatSupport.includes('image/png') ? 'image/png' : formatSupport[0];
homeControls=setupHome({icon,groups:toolGroups});
document.querySelectorAll('[data-upload]').forEach(b=>b.onclick=e=>{e.stopPropagation();if(!busy)$('files').click();});$('files').onchange=e=>addFiles(e.target.files);$('try-demo').onclick=demo;document.querySelectorAll('[data-sample]').forEach(b=>b.onclick=demo);
document.querySelectorAll('[data-open-studio]').forEach(b=>b.onclick=showStudio);
document.querySelectorAll('[data-start-tool]').forEach(b=>b.onclick=()=>{if(busy)return;homeControls.selectCard(b);showStudio();setTool(b.dataset.startTool);});
$('dropzone').onclick=()=>{if(!busy)$('files').click();};$('dropzone').onkeydown=e=>{if(e.target!==e.currentTarget)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();if(!busy)$('files').click();}};
$('home').onclick=showHome;$('return-studio').onclick=showStudio;$('dismiss-notice').onclick=()=>notice('');$('undo').onclick=()=>undo();$('redo').onclick=()=>undo(true);$('reset').onclick=reset;
$('close-panel').onclick=()=>panel(false);$('toggle-panel').onclick=()=>panel(!$('studio').classList.contains('panel-open'));
$('process').onclick=()=>{if(active())processItems([active()]);};$('top-export').onclick=()=>{if(active())processItems([active()]);};$('batch-process').onclick=()=>processItems(selected());$('make-zip').onclick=makeZip;
$('select-all').onclick=()=>{const all=items.every(i=>i.selected);items.forEach(i=>i.selected=!all);clearZip();renderThumbs();if(['batch','collage','watermark'].includes(currentTool)&&active())renderSettings();lockUI();};$('remove-selected').onclick=()=>removeItems(selected());
$('view-compare').onclick=()=>{comparing=true;schedulePreview();};$('view-edit').onclick=()=>{comparing=false;schedulePreview();};$('compare').oninput=updateCompare;
$('zoom-in').onclick=()=>{fitMode=false;zoom=Math.min(3,zoom*1.25);scaleFrame();};$('zoom-out').onclick=()=>{fitMode=false;zoom=Math.max(.005,zoom/1.25);scaleFrame();};$('fit').onclick=()=>{fitMode=true;fit();};new ResizeObserver(()=>{if(fitMode&&active())fit();}).observe($('viewport'));
let dragDepth=0;window.addEventListener('dragenter',e=>{if(!e.dataTransfer?.types.includes('Files'))return;e.preventDefault();dragDepth++;$('dropzone').classList.add('drag');$('studio').classList.add('file-drag');});window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;$('dropzone').classList.remove('drag');$('studio').classList.remove('file-drag');}});window.addEventListener('drop',e=>{e.preventDefault();dragDepth=0;$('dropzone').classList.remove('drag');$('studio').classList.remove('file-drag');if(e.dataTransfer?.files.length)addFiles(e.dataTransfer.files);});
document.addEventListener('keydown',e=>{if($('studio').hidden)return;const editing=e.target.matches('input,select,textarea,[contenteditable=true]');if(!editing&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();undo(e.shiftKey);}if(e.key==='Escape')panel(false);});


// Paste only files offered by the user's paste gesture; leave text fields alone.
document.addEventListener('paste', event => {
  if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault();
  if (!busy) addFiles(files);
});
window.addEventListener('beforeunload', event => {
  if (busy || items.some(item => item.history.length || item.future.length)) {
    event.preventDefault();
    event.returnValue = '';
  }
});

const draftPanel = $('draft-panel');
const draftMessage = $('draft-message');
async function updateDraftInfo() {
  try {
    const record = await readDraft();
    const canRestore = record?.version === 1 && Array.isArray(record.items) && record.items.length > 0;
    draftMessage.textContent = canRestore
      ? `${new Date(record.savedAt).toLocaleString('ko-KR')} · 이미지 ${record.items.length}장`
      : record ? '저장된 작업을 읽을 수 없습니다. 삭제하거나 새 작업으로 교체할 수 있습니다.' : '저장된 작업이 없습니다.';
    for (const id of ['draft-save','draft-load','draft-delete','draft-clear']) {
      const unavailable = id === 'draft-load' ? !canRestore : id === 'draft-delete' && !record;
      $(id).dataset.unavailable = String(unavailable);
      $(id).disabled = busy || unavailable;
    }
  } catch {
    draftMessage.textContent = '이 브라우저에서는 로컬 저장소를 사용할 수 없습니다.';
    for (const id of ['draft-save','draft-load','draft-delete','draft-clear']) { $(id).disabled = true; $(id).dataset.unavailable = 'true'; }
  }
}
draftPanel.addEventListener('toggle', () => {if (draftPanel.open) updateDraftInfo();});
async function runDraft(task) {
  if (busy) return;
  busy = true;
  lockUI();
  try { await task(); await updateDraftInfo(); }
  catch (error) { draftMessage.textContent = error?.name === 'QuotaExceededError'
    ? '저장 공간이 부족합니다. 이전 저장본은 유지됩니다.'
    : `작업 저장소를 사용할 수 없습니다. ${error?.message || ''}`; }
  finally { busy = false; lockUI(); }
}
$('draft-save').onclick = () => runDraft(async () => {
  if (!items.length) throw Error('먼저 이미지를 추가하세요.');
  const previous = await readDraft();
  if (previous && !confirm('이 기기에 저장된 이전 작업을 현재 작업으로 교체할까요?')) return;
  await saveDraft({version:1,savedAt:Date.now(),activeId,currentTool,assets:draftAssets(items),
    items:items.map(({id,file,w,h,settings,history,future,selected,sample}) =>
      ({id,file,w,h,settings,history,future,selected,sample}))});
});
$('draft-load').onclick = () => runDraft(async () => {
  const record = await readDraft();
  if (!record || record.version !== 1 || !record.items?.length) throw Error('복원할 작업이 없습니다.');
  if (items.length && !confirm('현재 작업을 저장된 작업으로 교체할까요?')) return;
  await formatsReady;
  const restored = [];
  try {
    for (const item of record.items) {
      const url = URL.createObjectURL(item.file);
      restored.push({...item,url,result:null,error:'',processing:false});
      await loadImage(url);
      for (const settings of [item.settings,...item.history,...item.future]) settings.mime = outputMime(settings.mime);
    }
    await restoreAssets(record.assets || [], restored);
  } catch (error) {
    restored.forEach(item => URL.revokeObjectURL(item.url));
    throw error;
  }
  for (const item of items) { discard(item); URL.revokeObjectURL(item.url); }
  items.splice(0,items.length,...restored);
  advanced.clean();
  activeId = items.some(item=>item.id===record.activeId) ? record.activeId : items[0].id;
  currentTool = tools.some(tool=>tool[0]===record.currentTool) ? record.currentTool : 'convert';
  cropDraft = null;
  comparing = false;
  draftPanel.open = false;
  showStudio();
});
$('draft-delete').onclick = () => runDraft(async () => {
  if (confirm('이 브라우저에 저장된 작업을 삭제할까요?')) await deleteDraft();
});

$('draft-clear').onclick = () => runDraft(async () => {
  if (confirm('저장된 작업과 사용자 프리셋을 모두 삭제할까요?')) {
    await draftOperation('readwrite', store => store.clear());
    if (currentTool === 'resize' && active()) renderSettings();
  }
});
