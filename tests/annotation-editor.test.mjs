import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {applyAnnotationEdit,createAnnotationEditor,createMap,createPointEditor,prepareAnnotationLayer,prepareMap,preparePointLayer} from '../dist/index.js';

const unwrap=result=>{
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
};
const metadata={title:'Original',url:'local:',license:'Test',version:'1',attribution:'Test'};
const geometry={type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{
  type:'Polygon',coordinates:[[[-15,-10],[15,-10],[15,10],[-15,10],[-15,-10]]],
}}]};
const data=unwrap(prepareMap(geometry,{source:metadata}));
const reference={layerId:'notes',id:'shape'};
function setup(options={},mapOptions={}){
  const {document,window}=parseHTML('<html><body><div id="map"></div></body></html>');
  const layer=unwrap(prepareAnnotationLayer([
    {id:'shape',kind:'polygon',anchors:[{type:'region',id:'land'},{type:'coordinate',coordinate:[4,4]},{type:'coordinate',coordinate:[-4,4]}],style:{fill:'#a1badc'}},
    {id:'label',kind:'label',anchor:{type:'region',id:'land'},text:'Source label'},
  ],{id:'notes'}));
  const map=unwrap(createMap(document.getElementById('map'),data,{projection:'equirectangular',annotationLayers:[layer],...mapOptions}));
  const commits=[],previews=[],cancels=[];
  const editor=unwrap(createAnnotationEditor(map,{onCommit:proposal=>commits.push(proposal),onPreview:proposal=>previews.push(proposal),onCancel:reason=>cancels.push(reason),...options}));
  return {window,map,root:map.getElement(),editor,layer,commits,previews,cancels};
}
function pointer(window,target,type,x,y,overrides={}){
  const e=new window.Event(type,{bubbles:true,cancelable:true});
  Object.assign(e,{pointerId:1,pointerType:'mouse',button:0,clientX:x,clientY:y,...overrides});
  target.dispatchEvent(e);
}
const handle=(root,key)=>root.querySelector('[data-annotation-edit-handle="'+key+'"]');

test('a dedicated pointer handle previews an edit without modifying the render or its geodata, and the proposal supports undo and redo',()=>{
  const {window,map,editor,root,layer,commits,previews}=setup();
  try {
    unwrap(editor.select(reference));
    assert.equal(root.querySelectorAll('[data-annotation-edit-handle]').length,4);
    const button=handle(root,'annotation');
    assert.equal(button.localName,'button');
    assert.match(button.getAttribute('aria-label'),/Mover anotación/);
    const initial=map.getFrame();
    pointer(window,button,'pointerdown',100,100);
    assert.equal(editor.isDragging(),true);
    pointer(window,window,'pointermove',126,112);
    assert.deepEqual(previews[0].delta,{x:26,y:12});
    assert.ok(root.querySelector('[data-annotation-edit-preview] path'));
    assert.equal(map.getFrame(),initial);
    pointer(window,window,'pointerup',130,116);
    assert.equal(root.querySelector('[data-annotation-edit-preview]'),null);
    assert.equal(editor.isDragging(),false);
    assert.equal(commits.length,1);
    const [proposal]=commits;
    assert.deepEqual(proposal.delta,{x:30,y:16});
    assert.deepEqual(proposal.annotation.offset,{x:30,y:16});
    assert.equal(proposal.original,layer.annotations[0]);
    assert.equal(proposal.annotation.anchors[0],layer.annotations[0].anchors[0]);
    unwrap(applyAnnotationEdit(map,proposal));
    assert.equal(map.getData(),data);
    assert.equal(map.captureState().options.annotationLayers[0].annotations[1],layer.annotations[1]);
    assert.equal(map.captureState().options.annotationLayers[0].annotations[0],proposal.annotation);
    assert.equal(applyAnnotationEdit(map,proposal).diagnostic.code,'STALE_ANNOTATION_EDIT');
    unwrap(applyAnnotationEdit(map,proposal,'undo'));
    assert.equal(map.captureState().options.annotationLayers[0].annotations[0],proposal.original);
    unwrap(applyAnnotationEdit(map,proposal));
    assert.equal(map.captureState().options.annotationLayers[0].annotations[0],proposal.annotation);
  }finally {map.destroy();}
});

test('arrow keys and the non-drag entry point change only the requested vertex offset',()=>{
  const {window,map,editor,root,layer,commits}=setup({keyboardStep:6});
  try {
    unwrap(editor.select(reference));
    const button=handle(root,'0'),key=new window.Event('keydown',{bubbles:true,cancelable:true});
    Object.assign(key,{key:'ArrowRight'});
    button.dispatchEvent(key);
    assert.equal(key.defaultPrevented,true);
    assert.equal(commits.length,1);
    const proposal=commits[0];
    assert.deepEqual(proposal.target,{kind:'anchor',index:0});
    assert.deepEqual(proposal.annotation.anchors[0],{type:'region',id:'land',offset:{x:6,y:0}});
    assert.equal(proposal.annotation.anchors[1],layer.annotations[0].anchors[1]);
    assert.equal(proposal.annotation.offset.x,0);
    const nudge=unwrap(editor.nudge({kind:'anchor',index:1},{x:0,y:7}));
    assert.deepEqual(nudge.annotation.anchors[1],{type:'coordinate',coordinate:[4,4],offset:{x:0,y:7}});
    assert.equal(editor.nudge({kind:'anchor',index:9},{x:0,y:7}).status,'invalid');
  }finally {map.destroy();}
});

test('frame replacement cancels a drag, touch scroll mode is respected, and ownership is removed on destruction',()=>{
  const {window,map,editor,root,cancels,commits}=setup({}, {touchInteraction:'page'});
  try {
    unwrap(editor.select(reference));
    const button=handle(root,'annotation');
    pointer(window,button,'pointerdown',100,100,{pointerType:'touch'});
    assert.equal(editor.isDragging(),false);
    pointer(window,button,'pointerdown',100,100);
    pointer(window,window,'pointermove',120,120);
    assert.ok(root.querySelector('[data-annotation-edit-preview]'));
    map.zoomBy(1.1);
    assert.equal(editor.isDragging(),false);
    assert.deepEqual(cancels,['frame-changed']);
    assert.equal(root.querySelector('[data-annotation-edit-preview]'),null);
    pointer(window,window,'pointerup',120,120);
    assert.equal(commits.length,0);
    editor.destroy();
    assert.equal(root.querySelector('[data-annotation-editor]'),null);
    assert.equal(createAnnotationEditor(map,{onCommit(){}}).status,'ok');
  }finally {map.destroy();}
});

test('a proposal can never be applied to another map or a newer annotation record',()=>{
  const first=setup(),second=setup();
  try {
    unwrap(first.editor.select(reference));
    const proposal=unwrap(first.editor.nudge({kind:'annotation'},{x:8,y:0}));
    assert.equal(applyAnnotationEdit(second.map,proposal).diagnostic.code,'STALE_ANNOTATION_EDIT');
    unwrap(first.map.updateOptions({annotationLayers:[second.layer]}));
    assert.equal(applyAnnotationEdit(first.map,proposal).diagnostic.code,'STALE_ANNOTATION_EDIT');
    assert.equal(applyAnnotationEdit(first.map,{...proposal}).diagnostic.code,'STALE_ANNOTATION_EDIT');
  }finally {first.map.destroy();second.map.destroy();}
});

test('an annotation handle owns the drag even when a point positioned beneath it is also editable',()=>{
  const points=unwrap(preparePointLayer([{id:'marker',coordinate:[0,0]}],{id:'points'}));
  const {window,map,editor,root}=setup({}, {pointLayers:[points]});
  try {
    const pointEditor=unwrap(createPointEditor(map,{onCommit(){}}));
    unwrap(editor.select(reference));
    const point=map.getFrame().pointLayers[0].points[0];
    pointer(window,handle(root,'annotation'),'pointerdown',point.x,point.y);
    assert.equal(editor.isDragging(),true);
    assert.equal(pointEditor.isDragging(),false);
  }finally {map.destroy();}
});
