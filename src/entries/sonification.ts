/** Playback is opt-in; importing this entry creates no audio or speech owner. */
export {prepareSonificationTimeline,prepareSonificationComposition,exportSonificationMidi,exportSonificationWav} from '@neural-maps/core';
export type {SonificationDatum,SonificationOptions,SonificationEvent,SonificationInstrument,SonificationMapping,SonificationTimeline,SonificationComposition,SonificationCompositionOptions,SonificationScore,SonificationTrack,SonificationTrackEvent,SonificationTrackInput,SonificationMidiOptions,SonificationWavOptions,SonificationWavWaveform} from '@neural-maps/core';
export {createSonification,createSonificationComposition} from '../sonification.js';
export type {MapSonificationOptions,MapSonificationState,MapSonification,MapSonificationTrackOptions,MapSonificationComposition,MapSonificationCompositionOptions,SonificationSource,SonificationObservation,SonificationWaveform,SonificationDiagnostic,SonificationEarcon} from '../sonification.js';
export {createSonificationSpeech} from '../sonification-speech.js';
export type {MapSonificationSpeechOptions,MapSonificationSpeechState,MapSonificationSpeech} from '../sonification-speech.js';
