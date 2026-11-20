import test from 'node:test';import assert from 'node:assert/strict';
import {createSonificationSpeech} from '../dist/sonification-speech.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},event=(id='original-zero',value=0)=>({id,name:'Original '+id,value,sourceIndex:0,startMs:0,durationMs:120,frequency:value===null?undefined:440,pan:0});
class Clock {now=0;next=0;tasks=new Map();install(){this.set=globalThis.setTimeout;this.clear=globalThis.clearTimeout;globalThis.setTimeout=(fn,ms)=>{const id=++this.next;this.tasks.set(id,{at:this.now+ms,fn});return id;};globalThis.clearTimeout=id=>this.tasks.delete(id);}tick(ms){this.now+=ms;for(const [id,task] of [...this.tasks])if(task.at<=this.now){this.tasks.delete(id);task.fn();}}restore(){globalThis.setTimeout=this.set;globalThis.clearTimeout=this.clear;}}
function setup(t){const clock=new Clock();clock.install();const synthesis={speaking:false,pending:false,cancelCalls:0,spoken:[],speak(utterance){this.spoken.push(utterance);this.speaking=true;},cancel(){this.cancelCalls++;this.speaking=false;this.pending=false;}},created=[],createUtterance=text=>{const utterance={text,onend:null,onerror:null};created.push(utterance);return utterance;},options={synthesis,ownership:'exclusive',createUtterance};t.after(()=>clock.restore());return {clock,synthesis,created,options};}
test('speech factory has no effects and explicit speak retains original zero/null context',t=>{
 const s=setup(t),states=[],speaker=unwrap(createSonificationSpeech({...s.options,lang:'es-ES',rate:1.2,pitch:.9,volume:.7,onState:state=>states.push(state)}));assert.equal(s.created.length,0);assert.equal(s.synthesis.spoken.length,0);assert.equal(s.clock.tasks.size,0);assert.equal(speaker.getState().status,'idle');unwrap(speaker.speak(event()));assert.equal(s.created[0].text,'Original original-zero: 0');assert.equal(s.created[0].lang,'es-ES');assert.equal(s.created[0].rate,1.2);assert.equal(s.created[0].pitch,.9);assert.equal(s.created[0].volume,.7);assert.equal(speaker.getState().activeSourceId,'original-zero');s.synthesis.speaking=false;s.created[0].onend();assert.equal(speaker.getState().status,'idle');assert.equal(s.clock.tasks.size,0);assert.equal(s.synthesis.cancelCalls,0);unwrap(speaker.speak(event('original-null',null)));assert.equal(s.created[1].text,'Original original-null: sin datos');speaker.stop();assert.equal(s.synthesis.cancelCalls,1);assert.equal(s.clock.tasks.size,0);speaker.destroy();assert.equal(s.synthesis.cancelCalls,1);assert(states.some(state=>state.status==='speaking'));
});
test('shared, already reserved and foreign busy queues are rejected without cancellation',t=>{
 const s=setup(t);for(const ownership of [undefined,'shared'])assert.equal(createSonificationSpeech({...s.options,ownership}).diagnostic.code,'SONIFICATION_SPEECH_OWNERSHIP');s.synthesis.pending=true;assert.equal(createSonificationSpeech(s.options).diagnostic.code,'SONIFICATION_SPEECH_BUSY');assert.equal(s.synthesis.cancelCalls,0);s.synthesis.pending=false;const speaker=unwrap(createSonificationSpeech(s.options));assert.equal(createSonificationSpeech(s.options).diagnostic.code,'SONIFICATION_SPEECH_BUSY');s.synthesis.speaking=true;assert.equal(speaker.speak(event()).diagnostic.code,'SONIFICATION_SPEECH_BUSY');speaker.stop();speaker.destroy();assert.equal(s.synthesis.cancelCalls,0);s.synthesis.speaking=false;const next=unwrap(createSonificationSpeech(s.options));next.destroy();
});
test('latest speak wins; stale handlers cannot finish its replacement and destroy releases only own work',t=>{
 const s=setup(t),speaker=unwrap(createSonificationSpeech(s.options));unwrap(speaker.speak(event('first')));const staleEnd=s.created[0].onend,staleError=s.created[0].onerror;unwrap(speaker.speak(event('second',2)));assert.equal(s.synthesis.cancelCalls,1);assert.equal(s.created[0].onend,null);staleEnd();staleError({error:'stale-error'});assert.equal(speaker.getState().activeSourceId,'second');assert.equal(speaker.getState().status,'speaking');assert.equal(s.clock.tasks.size,1);speaker.destroy();assert.equal(s.synthesis.cancelCalls,2);assert.equal(s.clock.tasks.size,0);assert.equal(speaker.getState().status,'destroyed');assert.equal(speaker.speak(event()).diagnostic.code,'SONIFICATION_SPEECH_DESTROYED');speaker.destroy();assert.equal(s.synthesis.cancelCalls,2);const next=unwrap(createSonificationSpeech(s.options));next.destroy();
});
test('speech errors and time budgets release handlers and timers',t=>{
 const s=setup(t),errors=[],speaker=unwrap(createSonificationSpeech({...s.options,maxDurationMs:50,onError:error=>errors.push(error)}));unwrap(speaker.speak(event()));s.synthesis.speaking=false;s.created[0].onerror({error:'voice-unavailable'});assert.equal(errors.at(-1).code,'SONIFICATION_SPEECH_ERROR');assert.equal(speaker.getState().status,'idle');assert.equal(s.clock.tasks.size,0);assert.equal(s.synthesis.cancelCalls,0);unwrap(speaker.speak(event()));s.clock.tick(50);assert.equal(errors.at(-1).code,'SONIFICATION_SPEECH_TIMEOUT');assert.equal(speaker.getState().status,'idle');assert.equal(s.created[1].onend,null);assert.equal(s.synthesis.cancelCalls,1);assert.equal(s.clock.tasks.size,0);speaker.destroy();
});
test('invalid inputs and throwing callbacks/factories cannot leave queued speech or timers',t=>{
 const s=setup(t);for(const changes of [{rate:0},{pitch:3},{volume:-1},{maxDurationMs:60001},{onState:true},{createUtterance:undefined}])assert.equal(createSonificationSpeech({...s.options,...changes}).status,'invalid');
 const plain=unwrap(createSonificationSpeech(s.options));for(const value of [undefined,{...event(),value:NaN},{...event(),id:''},{...event(),name:'x'.repeat(2049)}])assert.equal(plain.speak(value).status,'invalid');assert.equal(s.created.length,0);plain.destroy();
 for(const changes of [{format:()=>{throw Error('format failed');}},{format:()=>''},{createUtterance:()=>{throw Error('factory failed');}},{onState:()=>{throw Error('observer failed');},onError:()=>{throw Error('error observer failed');}}]){const speaker=unwrap(createSonificationSpeech({...s.options,...changes}));assert.equal(speaker.speak(event()).status,'invalid');assert.equal(speaker.getState().status,'idle');assert.equal(s.clock.tasks.size,0);speaker.destroy();}
 const original=s.synthesis.speak;s.synthesis.speak=()=>{throw Error('provider failed');};const broken=unwrap(createSonificationSpeech(s.options));assert.equal(broken.speak(event()).status,'invalid');assert.equal(broken.getState().status,'idle');assert.equal(s.clock.tasks.size,0);broken.destroy();s.synthesis.speak=original;
});
test('reentrant stop/destroy have priority over format/factory/state callbacks',t=>{
 const s=setup(t);let owner;owner=unwrap(createSonificationSpeech({...s.options,format:()=>{owner.destroy();return 'must not speak';}}));assert.equal(owner.speak(event()).diagnostic.code,'SONIFICATION_SPEECH_CANCELLED');assert.equal(s.created.length,0);assert.equal(s.synthesis.spoken.length,0);
 owner=unwrap(createSonificationSpeech({...s.options,createUtterance:text=>{owner.stop();return {text};}}));assert.equal(owner.speak(event()).diagnostic.code,'SONIFICATION_SPEECH_CANCELLED');assert.equal(s.synthesis.spoken.length,0);owner.destroy();
 owner=unwrap(createSonificationSpeech({...s.options,onState:state=>{if(state.status==='speaking')owner.stop();}}));assert.equal(owner.speak(event()).diagnostic.code,'SONIFICATION_SPEECH_CANCELLED');assert.equal(s.synthesis.spoken.length,0);assert.equal(s.clock.tasks.size,0);assert.equal(owner.getState().status,'idle');owner.destroy();
});
test('utterance reuse is rejected and custom formatter output stays bounded',t=>{
 const s=setup(t),reused={text:''},speaker=unwrap(createSonificationSpeech({...s.options,createUtterance:()=>reused,format:event=>event.id+' / '+event.value}));unwrap(speaker.speak(event()));assert.equal(reused.text,'original-zero / 0');speaker.stop();assert.equal(speaker.speak(event()).diagnostic.code,'INVALID_SONIFICATION_SPEECH_UTTERANCE');speaker.destroy();const tooLong=unwrap(createSonificationSpeech({...s.options,format:()=> 'a'.repeat(4097)}));assert.equal(tooLong.speak(event()).diagnostic.code,'INVALID_SONIFICATION_SPEECH_TEXT');assert.equal(s.clock.tasks.size,0);tooLong.destroy();
});

test('mapped geographic context and selected provider voice reach only the explicit utterance',t=>{
 const s=setup(t),voice={voiceURI:'voice-es',name:'Español',lang:'es-ES',default:false,localService:true};
 const speaker=unwrap(createSonificationSpeech({...s.options,voice}));
 const selected={...event('original-id',null),pitchValue:5,speech:'Puerto original al oeste, medición secundaria cinco.'};
 assert.equal(s.created.length,0);
 unwrap(speaker.speak(selected));
 assert.equal(s.created[0].text,selected.speech);assert.equal(s.created[0].voice,voice);assert.equal(s.created[0].lang,'es-ES');
 assert.equal(speaker.getState().activeSourceId,'original-id');
 speaker.destroy();
 assert.equal(s.synthesis.cancelCalls,1);
 const custom=unwrap(createSonificationSpeech({...s.options,voice,lang:'es-MX',format:e=>'Elegido '+e.id}));
 unwrap(custom.speak(selected));
 assert.equal(s.created[1].text,'Elegido original-id');assert.equal(s.created[1].lang,'es-MX');
 custom.destroy();
 assert.equal(createSonificationSpeech({...s.options,voice:{}}).status,'invalid');
});
