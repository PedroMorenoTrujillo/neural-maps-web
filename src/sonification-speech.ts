import type {MapResult,SonificationEvent} from '@neural-maps/core';
import type {SonificationDiagnostic} from './sonification.js';

export interface MapSonificationSpeechState {readonly status:'idle'|'speaking'|'destroyed';readonly activeSourceId:string|undefined;}
export interface MapSonificationSpeechOptions {
  readonly synthesis:Pick<SpeechSynthesis,'speak'|'cancel'|'speaking'|'pending'>;
  /** Native speech has no per-utterance cancel. The application must reserve this provider's queue exclusively. */
  readonly ownership:'exclusive';
  /** Must return a fresh, application-owned utterance. Called only by explicit speak(). */
  readonly createUtterance:(text:string)=>SpeechSynthesisUtterance;
  readonly format?:(event:SonificationEvent)=>string;readonly lang?:string;readonly voice?:SpeechSynthesisVoice;readonly rate?:number;readonly pitch?:number;readonly volume?:number;
  readonly maxDurationMs?:number;readonly onState?:(state:MapSonificationSpeechState)=>void;readonly onError?:(diagnostic:SonificationDiagnostic)=>void;
}
export interface MapSonificationSpeech {speak(event:SonificationEvent):MapResult<void>;stop():void;destroy():void;getState():MapSonificationSpeechState;}
const owners=new WeakMap<object,object>(),utterances=new WeakSet<object>();
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:Object.freeze({code,message,path:'sonification.speech'})});
/** Explicit speech owner. Construction never enqueues speech or allocates utterances. */
export function createSonificationSpeech(options:MapSonificationSpeechOptions):MapResult<MapSonificationSpeech>{
  if(!options||typeof options!=='object'||options.ownership!=='exclusive')return invalid('SONIFICATION_SPEECH_OWNERSHIP','Speech requires an explicitly reserved exclusive provider; shared native queues cannot cancel only this owner.');
  const synthesis=options.synthesis,create=options.createUtterance,voice=options.voice,rate=options.rate??1,pitch=options.pitch??1,volume=options.volume??1,maximum=options.maxDurationMs??15000;
  if(!synthesis||typeof synthesis!=='object'||typeof synthesis.speak!=='function'||typeof synthesis.cancel!=='function'||typeof synthesis.speaking!=='boolean'||typeof synthesis.pending!=='boolean'||typeof create!=='function')return invalid('SONIFICATION_SPEECH_UNSUPPORTED','Expected an injected speech provider and utterance factory.');
  if(options.lang!==undefined&&(typeof options.lang!=='string'||options.lang.length>128)||!Number.isFinite(rate)||rate<.1||rate>10||!Number.isFinite(pitch)||pitch<0||pitch>2||!Number.isFinite(volume)||volume<0||volume>1||!Number.isSafeInteger(maximum)||maximum<1||maximum>60000)return invalid('INVALID_SONIFICATION_SPEECH_OPTIONS','Invalid speech language, rate, pitch, volume or duration budget.');
  if(voice!==undefined&&(!voice||typeof voice!=='object'||typeof voice.voiceURI!=='string'||!voice.voiceURI||typeof voice.lang!=='string'))return invalid('INVALID_SONIFICATION_SPEECH_OPTIONS','Expected a voice returned by the speech provider.');
  for(const callback of [options.format,options.onState,options.onError])if(callback!==undefined&&typeof callback!=='function')return invalid('INVALID_SONIFICATION_SPEECH_OPTIONS','Speech callbacks must be functions.');
  if(owners.has(synthesis)||synthesis.speaking||synthesis.pending)return invalid('SONIFICATION_SPEECH_BUSY','The injected speech provider is already owned or has another active/pending utterance.');
  const reservation={},format=options.format??((event:SonificationEvent)=>event.speech??event.name+': '+(event.value===null?'sin datos':String(event.value))),lang=options.lang??voice?.lang,onState=options.onState,onError=options.onError;
  owners.set(synthesis,reservation);let status:MapSonificationSpeechState['status']='idle',active:SpeechSynthesisUtterance|undefined,activeSourceId:string|undefined,timer:ReturnType<typeof setTimeout>|undefined,generation=0;
  const state=():MapSonificationSpeechState=>Object.freeze({status,activeSourceId});
  function report(result:Extract<MapResult<never>,{status:'invalid'}>){try{onError?.(result.diagnostic);}catch{}return result;}
  function clear(cancel:boolean){const utterance=active;active=undefined;activeSourceId=undefined;if(timer!==undefined)clearTimeout(timer);timer=undefined;if(utterance){utterance.onend=null;utterance.onerror=null;if(cancel)try{synthesis.cancel();}catch{}}}
  function emit():boolean{try{onState?.(state());return true;}catch(error){generation++;clear(true);if(status!=='destroyed')status='idle';report(invalid('SONIFICATION_SPEECH_CALLBACK_ERROR',error instanceof Error?error.message:'Speech state callback failed.'));return false;}}
  function stop(){if(status==='destroyed')return;generation++;clear(true);status='idle';emit();}
  function destroy(){if(status==='destroyed')return;generation++;clear(true);status='destroyed';if(owners.get(synthesis)===reservation)owners.delete(synthesis);emit();}
  function speak(event:SonificationEvent):MapResult<void>{
    if(status==='destroyed')return invalid('SONIFICATION_SPEECH_DESTROYED','Speech owner has been destroyed.');
    if(!event||typeof event!=='object'||typeof event.id!=='string'||!event.id.trim()||event.id.length>2048||typeof event.name!=='string'||event.name.length>2048||(event.value!==null&&(typeof event.value!=='number'||!Number.isFinite(event.value))))return invalid('INVALID_SONIFICATION_SPEECH_EVENT','Expected an original sonification event with a bounded identity and finite/null value.');
    // With no owned utterance, a busy provider is foreign and must never be cancelled.
    if(!active&&(synthesis.speaking||synthesis.pending))return invalid('SONIFICATION_SPEECH_BUSY','The provider queue contains speech outside this owner.');
    const token=++generation;clear(true);status='idle';
    try{
      const text=format(event);if(token!==generation)return invalid('SONIFICATION_SPEECH_CANCELLED','Speech was cancelled.');if(typeof text!=='string'||!text.trim()||text.length>4096)return report(invalid('INVALID_SONIFICATION_SPEECH_TEXT','Speech text must contain at most 4096 characters.'));
      const utterance=create(text);if(!utterance||typeof utterance!=='object'||utterances.has(utterance))return report(invalid('INVALID_SONIFICATION_SPEECH_UTTERANCE','The factory must return a fresh owned utterance.'));utterances.add(utterance);if(token!==generation)return invalid('SONIFICATION_SPEECH_CANCELLED','Speech was cancelled.');
      utterance.text=text;utterance.rate=rate;utterance.pitch=pitch;utterance.volume=volume;if(lang!==undefined)utterance.lang=lang;if(voice!==undefined)utterance.voice=voice;active=utterance;activeSourceId=event.id;status='speaking';
      utterance.onend=()=>{if(token!==generation||active!==utterance)return;clear(false);status='idle';emit();};
      utterance.onerror=error=>{if(token!==generation||active!==utterance)return;generation++;clear(false);status='idle';report(invalid('SONIFICATION_SPEECH_ERROR',error.error||'Speech synthesis failed.'));emit();};
      timer=setTimeout(()=>{if(token!==generation||active!==utterance)return;generation++;clear(true);status='idle';report(invalid('SONIFICATION_SPEECH_TIMEOUT','Speech exceeded its explicit duration budget.'));emit();},maximum);
      if(!emit())return invalid('SONIFICATION_SPEECH_CALLBACK_ERROR','Speech state callback failed.');if(token!==generation)return invalid('SONIFICATION_SPEECH_CANCELLED','Speech was cancelled.');synthesis.speak(utterance);return token===generation?{status:'ok',value:undefined}:invalid('SONIFICATION_SPEECH_CANCELLED','Speech was cancelled.');
    }catch(error){if(token===generation){generation++;clear(true);status='idle';emit();}return report(invalid('SONIFICATION_SPEECH_ERROR',error instanceof Error?error.message:'Unable to speak the selected original measurement.'));}
  }
  return {status:'ok',value:Object.freeze({speak,stop,destroy,getState:state})};
}
