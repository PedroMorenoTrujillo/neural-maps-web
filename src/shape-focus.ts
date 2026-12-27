const svg='http://www.w3.org/2000/svg';
const attributes=['d','cx','cy','r','rx','ry','x','y','width','height','transform','clip-path'];

/** Use the painted SVG primitives, including their local coordinate system.
 * Only replace native focus after a usable geometry has been found. */
export function createShapeFocus(root:HTMLElement,accent:()=>string){
  let target:SVGElement|undefined;
  const rings:SVGElement[]=[];
  function clear(){
    target?.removeAttribute('data-map-shape-target');
    target=undefined;
    for(const ring of rings)ring.remove();
    rings.length=0;
  }
  function trace(source:SVGElement){
    const parent=source.parentElement;
    if(!parent)return;
    const image=source.localName==='use';
    const ring=root.ownerDocument.createElementNS(svg,image?'rect':source.localName);
    // PNG symbols reference a unit image with translation, scale and rotation.
    if(image){ring.setAttribute('width','1');ring.setAttribute('height','1');}
    for(const key of attributes){
      const value=source.getAttribute(key);
      if(value!==null)ring.setAttribute(key,value);
    }
    ring.setAttribute('data-map-shape-focus','');
    ring.setAttribute('pointer-events','none');
    ring.setAttribute('aria-hidden','true');
    ring.setAttribute('fill','none');
    ring.setAttribute('vector-effect','non-scaling-stroke');
    ring.setAttribute('stroke-linejoin','round');
    ring.setAttribute('stroke-width','3');
    ring.setAttribute('stroke-dasharray','5 3');
    ring.setAttribute('stroke',accent());
    parent.append(ring);
    rings.push(ring);
  }
  function focus(eventTarget:EventTarget|null){
    clear();
    const node=eventTarget as SVGElement|null;
    if(!node?.matches?.('[data-area],[data-tile],[data-point],[data-marker],[data-route],[data-annotation]'))return;
    if(node.hasAttribute('data-region-fill')&&node.nextElementSibling?.hasAttribute('data-region-boundary')){
      trace(node.nextElementSibling as SVGElement);
    }else if(node.localName==='g'){
      const shapes=node.querySelectorAll<SVGElement>('path,circle,ellipse,rect');
      for(const shape of shapes){
        if(shape.closest('defs')||shape.hasAttribute('data-flow-stroke')&&shape.parentElement?.querySelector('[data-flow-fill]'))continue;
        trace(shape);
        if(node.hasAttribute('data-marker'))break; // outer halo, not the inner dot
      }
      const image=node.querySelector<SVGElement>('[data-point-image-state] use');
      if(!rings.length&&image)trace(image);
    }else if(node.localName==='path'||node.localName==='circle')trace(node);
    if(!rings.length)return;
    target=node;
    node.setAttribute('data-map-shape-target','');
  }
  function repaint(){
    if(!target)return;
    if(!root.contains(target)){clear();return;}
    for(const ring of rings){
      ring.setAttribute('stroke',accent());
      // Selection and hover contours are appended during paint.
      if(target.hasAttribute('data-area'))ring.parentElement?.append(ring);
    }
  }
  return {focus,clear,repaint};
}
