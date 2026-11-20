/** Playback is opt-in; importing this entry creates no audio or speech owner. */
export {prepareSonificationTimeline,exportSonificationMidi,exportSonificationWav} from '@neural-maps/core';
export type {SonificationDatum,SonificationOptions,SonificationEvent,SonificationInstrument,SonificationMapping,SonificationTimeline,SonificationMidiOptions,SonificationWavOptions,SonificationWavWaveform} from '@neural-maps/core';
export {createSonification} from '../sonification.js';
export type {MapSonificationOptions,MapSonificationState,MapSonification,SonificationSource,SonificationObservation,SonificationWaveform,SonificationDiagnostic,SonificationEarcon} from '../sonification.js';
export {createSonificationSpeech} from '../sonification-speech.js';
export type {MapSonificationSpeechOptions,MapSonificationSpeechState,MapSonificationSpeech} from '../sonification-speech.js';
