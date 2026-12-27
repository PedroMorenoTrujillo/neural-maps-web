import type {MapOptions} from './types.js';
/** Ordinary maps select on navigation. Multi/toggle owners preview until activation. */
export const confirmRegion=new WeakSet<HTMLElement>();
export function keyboardHelp(en:boolean,pan:boolean,confirm:boolean):string{
  const keys=pan?(en?'Home and End':'Inicio y Fin'):(en?'Arrow keys':'Flechas');
  const action=confirm?(en?'browse regions. Enter or Space to select':'recorrer regiones. Intro o espacio para seleccionar'):
    (en?'select regions':'seleccionar regiones');
  return en?'Interactive map. Drag to pan, pinch to zoom. '+keys+' to '+action+'. Plus and minus to zoom. Zero to reset.':
    'Mapa interactivo. Arrastra para mover y pellizca para ampliar. '+keys+': '+action+'. Más y menos para zoom. Cero para restablecer.';
}
export function refreshKeyboardHelp(root:HTMLElement,options:MapOptions){
  const lang=root.closest?.('[lang]')?.getAttribute('lang')||root.ownerDocument.documentElement.lang||'';
  root.querySelector('.nm-map-surface')?.setAttribute('aria-label',keyboardHelp(/^en(?:-|$)/i.test(lang),options.navigation?.keyboardPan==='always',confirmRegion.has(root)));
}
