// Code-only front-end regression tests. These do not replace browser dialog/device tests.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function harness(){
 const nodes=new Map(),responses=[];let accept=false,prompts=0;
 const el=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',textContent:'',hidden:true,disabled:false,listeners:{},style:{},children:[],appendChild(n){this.children.push(n)},append(...nodes){this.children.push(...nodes)},setAttribute(){},classList:{add(){},remove(){},toggle(){}},addEventListener(e,fn){this.listeners[e]=fn},scrollIntoView(){},focus(){},replaceChildren(){this.children=[];this.textContent=''},closest(){return el(this.id+'-parent')}});return nodes.get(id);};
 let created=0;
 const ctx=vm.createContext({document:{addEventListener(){},createElement(){return el('created-'+(++created));},getElementById:el,querySelector(s){return s.includes('eval-row')?el('eval-row'):null},querySelectorAll(s){return s.includes('data-nw-')?responses:[];}},window:{scrollTo(){}},URLSearchParams,console,setTimeout,clearTimeout,setInterval,clearInterval,localStorage:{getItem(){return null},setItem(){}},confirm(){prompts++;return accept;}});
 vm.runInContext(fs.readFileSync('public/app.js','utf8'),ctx);
 vm.runInContext(`switchTab=name=>{STATE.activeTab=name};startTimer=()=>{STATE.timer.isRunning=true};stopTimer=()=>{STATE.timer.isRunning=false};updateCharCount=()=>{};setupPills=()=>{};showToast=()=>{};
 mountNetworkExercise=quest=>{STATE.nwChoice=null;document.querySelectorAll('[data-nw-answer]').forEach(i=>i.value='');};
 renderHeroQuest({title:'Report recommendation',category:'ai',type:'report',reason:'r',criteria:'c'},'rule','');initRunMode();`,ctx);
 return {ctx,el,responses,run:code=>vm.runInContext(code,ctx),setAccept:value=>{accept=value},prompts:()=>prompts};
}
const first={title:'2025 pm2 Q1',sourceLabel:'NW',kind:'written',itemId:'exam:nw-07_haru-pm2-1',minutes:120};
const second={...first,title:'2025 pm2 Q2',itemId:'exam:nw-07_haru-pm2-2'};
(async()=>{
 const h=harness();h.ctx.first=first;h.ctx.second=second;h.run('startNetworkQuestion(first)');
 h.responses.push({value:'Long answer stays here'});h.run("STATE.nwChoice='ア'");
 h.el('btnCancelRun').listeners.click();assert.equal(h.el('questRunCard').hidden,false);assert.equal(h.responses[0].value,'Long answer stays here');assert(h.run('STATE.timer.isRunning'));
 h.setAccept(true);h.el('btnCancelRun').listeners.click();
 assert.equal(h.el('questRunCard').hidden,true);assert.equal(h.el('heroTitle').textContent,h.run('STATE.currentQuest.title'));assert.equal(h.el('heroTitle').textContent,'NW '+first.title);assert.equal(h.run('STATE.timer.isRunning'),false);
 h.run('startQuestRun(STATE.currentQuest)');assert.equal(h.el('runTitle').textContent,h.el('heroTitle').textContent);assert.equal(h.responses[0].value,'');
 h.responses[0].value='Unsaved written response';h.run("STATE.activeTab='library'");h.setAccept(false);let count=h.prompts();
 h.run('startNetworkQuestion(second)');assert.equal(h.prompts(),count+1);assert.equal(h.run('STATE.currentQuest.itemId'),first.itemId);assert.equal(h.responses[0].value,'Unsaved written response');assert.equal(h.run('STATE.activeTab'),'quest');assert.equal(h.el('questRunCard').hidden,false);
 h.setAccept(true);h.run('startNetworkQuestion(second)');assert.equal(h.run('STATE.currentQuest.itemId'),second.itemId);assert.equal(h.responses[0].value,'');
 // A recommendation response may also replace a hidden running exercise.
 h.responses[0].value='Do not discard via recommendation';h.setAccept(false);
 h.ctx.reply={quest:{title:'New report',category:'ai',type:'report'},allCandidates:[]};h.run('api=async()=>reply');
 await h.run('loadRecommendedQuest()');assert.equal(h.run('STATE.currentQuest.itemId'),second.itemId);assert.equal(h.responses[0].value,'Do not discard via recommendation');assert.equal(h.el('questRunCard').hidden,false);
 // Starting a quiz from the library must protect the same answer fields.
 h.run("api=async()=>({cards:[{id:'test-card'}]})");count=h.prompts();await h.run("startQuizRun({title:'AP quiz',type:'一問一答'})");assert.equal(h.prompts(),count+1);assert.equal(h.responses[0].value,'Do not discard via recommendation');assert.equal(h.run('STATE.currentQuest.itemId'),second.itemId);
 // Selecting another hero candidate also cannot silently discard a response.
 h.ctx.candidate={id:'report',title:'Selected report',category:'ai',type:'report'};
 h.run('STATE.allCandidates=[candidate];openCandidatesModal()');count=h.prompts();
 h.el('questListBody').children[0].listeners.click();assert.equal(h.prompts(),count+1);assert.equal(h.responses[0].value,'Do not discard via recommendation');assert.equal(h.run('STATE.currentQuest.itemId'),second.itemId);
 // A late recommendation started before a selected exercise cannot replace it.
 const race=harness();race.ctx.first=first;let release;race.ctx.apiReply=()=>new Promise(resolve=>{release=resolve;});race.run('api=apiReply');let pending=race.run('loadRecommendedQuest()');race.run('startNetworkQuestion(first)');release({quest:{title:'Late report',category:'ai'}});await pending;assert.equal(race.run('STATE.currentQuest.itemId'),first.itemId);assert.equal(race.el('questRunCard').hidden,false);
 // An older NW content load cannot clear a newly started exercise.
 const mounted=harness();mounted.ctx.first={...first,category: 'nw'};
 mounted.run("STATE.currentQuest=first;document.getElementById('questRunCard').hidden=false");
 vm.runInContext(fs.readFileSync('public/nw-exercise.js','utf8'),mounted.ctx);
 let releaseContent;mounted.ctx.loadContent=()=>new Promise(resolve=>{releaseContent=resolve});mounted.run('api=loadContent');
 const staleMount=mounted.run('mountNetworkExercise(first)');
 mounted.run("STATE.currentQuest={category:'ai'};mountNetworkExercise(STATE.currentQuest)");
 releaseContent({network:[]});await staleMount;assert.equal(mounted.run('STATE.nwQuestion'),null);assert.equal(mounted.el('nwExercise').hidden,true);
 // A stale fallback failure must not overwrite a newer NW exercise's display.
 const failed=harness();failed.ctx.first={...first,category:'nw'};failed.ctx.second={...second,category:'nw'};
 failed.run("STATE.currentQuest=first;document.getElementById('questRunCard').hidden=false");
 vm.runInContext(fs.readFileSync('public/nw-exercise.js','utf8'),failed.ctx);
 let rejectContent;failed.ctx.loadContent=()=>new Promise((resolve,reject)=>{rejectContent=reject});failed.run('api=loadContent');
 const staleFailure=failed.run('mountNetworkExercise(first)');
 // Q2 fully renders before the older Q1 request fails.
 let resolveCurrent,rejectCurrent;failed.ctx.loadCurrent=()=>new Promise((resolve,reject)=>{resolveCurrent=resolve;rejectCurrent=reject});failed.run('api=loadCurrent;STATE.currentQuest=second');
 const currentMount=failed.run('mountNetworkExercise(second)');
 resolveCurrent({network:[{...second,kind:'choice',sourceLabel:'NW Q2',images:['/q2.webp'],pdfPages:[1],correctChoice:'ア'}]});await currentMount;
 const renderedChildren=failed.el('nwExercise').children.length;assert(renderedChildren>0);
 rejectContent(new Error('Older request failed'));await staleFailure;
 assert.equal(failed.el('nwExercise').textContent,'');assert.equal(failed.el('nwExercise').children.length,renderedChildren);assert.equal(failed.run('STATE.nwQuestion.itemId'),second.itemId);assert.equal(failed.run('STATE.currentQuest.itemId'),second.itemId);
 // An active failure still displays the actionable error.
 failed.run('STATE.library=null');const activeFailure=failed.run('mountNetworkExercise(second)');
 rejectCurrent(new Error('Current request failed'));await activeFailure;
 assert.equal(failed.el('nwExercise').textContent,'問題を読み込めませんでした。もう一度開始してください。');
 // Interruption invalidates a load even if no subsequent mount increments its generation.
 const interrupted=failed.run('mountNetworkExercise(second)');failed.el('questRunCard').hidden=true;failed.el('nwExercise').textContent='Interrupted display';
 rejectCurrent(new Error('Interrupted request failed'));await interrupted;assert.equal(failed.el('nwExercise').textContent,'Interrupted display');
 const replaced=failed.run("document.getElementById('questRunCard').hidden=false;mountNetworkExercise(second)");failed.run('STATE.currentQuest=first');failed.el('nwExercise').textContent='Replacement display';
 rejectCurrent(new Error('Replaced request failed'));await replaced;assert.equal(failed.el('nwExercise').textContent,'Replacement display');
 // Saving cannot be interrupted, even by a confirmed switch.
 h.el('btnCompleteQuest').disabled=true;h.setAccept(true);count=h.prompts();h.run('startNetworkQuestion(first)');assert.equal(h.prompts(),count);assert.equal(h.run('STATE.currentQuest.itemId'),second.itemId);
 const series=harness();series.ctx.first=first;series.ctx.second=second;
 series.run('initHeroActions();startNetworkQuestion(first,null,false,[first,second],0)');
 assert.match(series.el('runTitle').textContent,/1 \/ 2問/);
 series.el('questRunCard').hidden=true;series.el('btnCompNext').listeners.click();
 assert.equal(series.run('STATE.currentQuest.itemId'),second.itemId);
 assert.match(series.el('runTitle').textContent,/2 \/ 2問/);
 series.run('loadRecommendedQuest=()=>{STATE.seriesFinished=true}');
 series.el('questRunCard').hidden=true;series.el('btnCompNext').listeners.click();
 assert.equal(series.run('STATE.seriesFinished'),true,'Network session ends at selected count');
 // Direct NW (no library visit) still finds and starts the next same-part question.
 const direct=harness();direct.ctx.first={...first,year:2025,part:'pm2',no:1};direct.ctx.second={...second,year:2025,part:'pm2',no:2};
 direct.run("initHeroActions();startNetworkQuestion(first);STATE.library=null;loadLibrary=async()=>{STATE.catalogCalls=(STATE.catalogCalls||0)+1;return {network:[first,second]}}");
 direct.el('questRunCard').hidden=true;
 await direct.el('btnCompNext').listeners.click();
 assert.equal(direct.run('STATE.catalogCalls'),1);
 assert.equal(direct.run('STATE.currentQuest.itemId'),second.itemId);
 // A pending catalog read cannot navigate away from a different tab.
 let releaseNext;direct.ctx.nextCatalog=()=>new Promise(resolve=>{releaseNext=resolve});
 direct.run("startNetworkQuestion(first);STATE.library=null;loadLibrary=nextCatalog");
 direct.el('questRunCard').hidden=true;
 const late=direct.el('btnCompNext').listeners.click();
 direct.run("switchTab('settings')");
 releaseNext({network:[direct.ctx.first,direct.ctx.second]});await late;
 assert.equal(direct.run('STATE.activeTab'),'settings');
 assert.equal(direct.run('STATE.currentQuest.itemId'),first.itemId);
 console.log('Front-end VM: cancel/restart hero identity, bounded NW sessions, protected switches, late responses and in-flight save passed. Native confirm and device layout remain browser checks.');
})().catch(e=>{console.error(e);process.exitCode=1;});


