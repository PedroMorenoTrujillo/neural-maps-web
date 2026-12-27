import type {MapFrame,MapCamera,MapLayout} from '@neural-maps/core';

// Layout coordinates are the actual projected geometry in pixels at zoom 1.
// Frames share layouts, so pointer moves never walk paths or reproject points.
type Extent={left:number;top:number;right:number;bottom:number};
const extents=new WeakMap<MapLayout,Extent>();
function extent(layout:MapLayout):Extent{
  const cached=extents.get(layout);
  if(cached)return cached;
  const box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
  for(const {bounds} of layout.features){
    if(!bounds)continue;
    box.left=Math.min(box.left,bounds.left);
    box.right=Math.max(box.right,bounds.right);
    box.top=Math.min(box.top,bounds.top);
    box.bottom=Math.max(box.bottom,bounds.bottom);
  }
  extents.set(layout,box);
  return box;
}

function axis(offset:number,size:number,min:number,max:number,zoom:number){
  const half=size/2;
  const start=(min-half)*zoom, end=(max-half)*zoom;
  // A small map can move within the viewport. For a zoomed map, stop
  // once the far edge is inside the viewport by a modest gutter.
  const margin=Math.min(64,size*.14,(end-start)*.25);
  const a=-half-start, b=half-end;
  return Math.max(Math.min(a,b)-margin,Math.min(Math.max(a,b)+margin,offset));
}

export function boundPan(frame:MapFrame,camera:MapCamera,mode:'map'|'none'='map'):MapCamera{
  if(mode==='none'||frame.projection==='orthographic'||frame.rasterLayers.length)return camera;
  const box=extent(frame.layout);
  if(!Number.isFinite(box.left))return camera;
  const panX=axis(camera.panX,frame.width,box.left,box.right,camera.zoom);
  const panY=axis(camera.panY,frame.height,box.top,box.bottom,camera.zoom);
  return panX===camera.panX&&panY===camera.panY?camera:{zoom:camera.zoom,panX,panY};
}
